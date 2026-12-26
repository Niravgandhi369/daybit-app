import fs from 'node:fs'
import path from 'node:path'

const VALID_STATUSES = new Set([
  'PENDING',
  'IN_PROGRESS',
  'IMPLEMENTED',
  'VERIFIED',
  'PREVIOUSLY_SATISFIED',
  'BLOCKED',
  'OWNER_DEPENDENT',
  'DEFERRED',
  'OUTSIDE_SCOPE',
])

const VALID_MISSION_STATUSES = new Set([
  'COMPLETE',
  'PARTIAL',
  'BLOCKED',
  'INTERRUPTED',
  'READY_FOR_OWNER_ACCEPTANCE',
])

const REQUIRED_FIELDS = [
  'id',
  'requirementRef',
  'missionRef',
  'scopeAuthorization',
  'intendedOutcome',
  'concreteDeliverable',
  'priority',
  'dependencies',
  'status',
  'acceptanceCriteria',
  'evidenceReferences',
  'remainingLimitations',
  'nextAction',
]

export function validateExecutionRegister(register) {
  const errors = []
  const warnings = []

  if (!register || typeof register !== 'object') {
    return { valid: false, errors: ['Register must be a JSON object.'], warnings, remainingActionable: [] }
  }

  const mission = register.mission
  if (!mission || !VALID_MISSION_STATUSES.has(mission.status)) {
    errors.push(`Invalid or missing mission.status: ${mission?.status}`)
  }

  const sections = ['authorizedQueue', 'futureBacklog', 'completedHistorical', 'deferred']
  for (const sec of sections) {
    if (!Array.isArray(register[sec])) {
      errors.push(`Missing array section: ${sec}`)
    }
  }
  if (errors.length > 0) {
    return { valid: false, errors, warnings, remainingActionable: [] }
  }

  const authorizedIds = new Set(register.authorizedQueue.map((t) => t?.id).filter(Boolean))
  const amendedOut = new Set(
    Array.isArray(mission?.justifiedScopeAmendments)
      ? mission.justifiedScopeAmendments.map((a) => a?.id).filter(Boolean)
      : []
  )
  if (Array.isArray(mission?.requiredDeliverableIds)) {
    for (const reqId of mission.requiredDeliverableIds) {
      if (!authorizedIds.has(reqId) && !amendedOut.has(reqId)) {
        errors.push(`Required mission deliverable ${reqId} is missing from authorizedQueue (and has no justifiedScopeAmendments entry).`)
      }
    }
  }

  const allTasks = []
  const byId = new Map()

  for (const sec of sections) {
    for (const task of register[sec]) {
      allTasks.push({ sec, task })
      if (!task.id || typeof task.id !== 'string') {
        errors.push(`Task in ${sec} is missing string id.`)
        continue
      }
      if (byId.has(task.id)) {
        errors.push(`Duplicate task ID detected: ${task.id}`)
      } else {
        byId.set(task.id, { sec, task })
      }
    }
  }

  for (const { sec, task } of allTasks) {
    for (const field of REQUIRED_FIELDS) {
      if (task[field] === undefined || task[field] === null || task[field] === '') {
        errors.push(`Task ${task.id || '(unknown)'} in ${sec} is missing required field: ${field}`)
      }
    }

    if (!VALID_STATUSES.has(task.status)) {
      errors.push(`Task ${task.id} has invalid status: ${task.status}`)
    }

    if (!Array.isArray(task.dependencies)) {
      errors.push(`Task ${task.id} dependencies must be an array.`)
    } else {
      for (const depId of task.dependencies) {
        if (!byId.has(depId)) {
          errors.push(`Task ${task.id} references unknown dependency: ${depId}`)
        } else if (depId === task.id) {
          errors.push(`Task ${task.id} cannot depend on itself.`)
        } else if (task.status === 'VERIFIED' || task.status === 'IMPLEMENTED') {
          const depStatus = byId.get(depId).task.status
          if (depStatus === 'PENDING' || depStatus === 'IN_PROGRESS' || depStatus === 'BLOCKED') {
            errors.push(`Task ${task.id} is ${task.status} while dependency ${depId} is ${depStatus}.`)
          }
        }
      }
    }

    if (
      (task.status === 'VERIFIED' || task.status === 'PREVIOUSLY_SATISFIED') &&
      (!Array.isArray(task.evidenceReferences) || task.evidenceReferences.length === 0)
    ) {
      errors.push(`Task ${task.id} is ${task.status} without evidenceReferences.`)
    }

    if (task.status === 'VERIFIED') {
      if (!Array.isArray(task.acceptanceCriteria) || task.acceptanceCriteria.length === 0) {
        errors.push(`Task ${task.id} is VERIFIED without acceptanceCriteria.`)
      } else if (Array.isArray(task.evidenceReferences)) {
        const hasPlaceholder = task.evidenceReferences.some((e) => /^(todo|tbd|n\/a|pending|none)$/i.test(String(e || '').trim()))
        if (hasPlaceholder) {
          errors.push(`Task ${task.id} (VERIFIED) contains placeholder evidence.`)
        }
        if (task.evidenceReferences.length < task.acceptanceCriteria.length) {
          errors.push(
            `Task ${task.id} (VERIFIED) has fewer evidenceReferences (${task.evidenceReferences.length}) than acceptanceCriteria (${task.acceptanceCriteria.length}).`
          )
        }
        if (Array.isArray(task.criteriaEvidence)) {
          for (const crit of task.acceptanceCriteria) {
            const match = task.criteriaEvidence.find(
              (ce) => ce && ce.criterion === crit && String(ce.evidence || '').trim() && !/^(todo|tbd|n\/a|pending|none)$/i.test(String(ce.evidence).trim())
            )
            if (!match) {
              errors.push(`Task ${task.id} (VERIFIED) lacks specific criteriaEvidence mapping for criterion: "${crit}".`)
            }
          }
        }
      }
    }

    if (task.status === 'BLOCKED' || task.status === 'DEFERRED' || task.status === 'OWNER_DEPENDENT') {
      const reason = String(task.remainingLimitations || '').trim()
      const nextAct = String(task.nextAction || '').trim()
      if (!reason || !nextAct) {
        errors.push(`Task ${task.id} (${task.status}) must record both remainingLimitations and nextAction.`)
      }
      if (task.status === 'DEFERRED' && /quota|too hard|additional effort|context exhausted/i.test(reason)) {
        errors.push(`Task ${task.id} has an unjustified deferral reason ("${reason}").`)
      }
    }

    if (task.status === 'IN_PROGRESS' && !String(task.nextAction || '').trim()) {
      errors.push(`Task ${task.id} (IN_PROGRESS) must specify nextAction for resumption.`)
    }

    if (sec === 'futureBacklog') {
      if (task.scopeAuthorization !== 'OUTSIDE_CURRENT_MISSION' || task.status === 'PENDING' || task.status === 'IN_PROGRESS') {
        errors.push(`Future backlog task ${task.id} must have scopeAuthorization=OUTSIDE_CURRENT_MISSION and non-executable status.`)
      }
    }
  }

  const remainingActionable = register.authorizedQueue
    .filter((t) => t.status === 'PENDING' || t.status === 'IN_PROGRESS' || t.status === 'IMPLEMENTED')
    .map((t) => `${t.id} (${t.status})`)

  const blockedAuthorized = register.authorizedQueue.filter((t) => t.status === 'BLOCKED')
  const ownerDependentAuthorized = register.authorizedQueue.filter((t) => t.status === 'OWNER_DEPENDENT')

  if (mission?.status === 'COMPLETE') {
    if (remainingActionable.length > 0) {
      errors.push(`Mission cannot be COMPLETE while actionable tasks remain: ${remainingActionable.join(', ')}`)
    }
    if (blockedAuthorized.length > 0) {
      errors.push(`Mission cannot be COMPLETE with BLOCKED tasks: ${blockedAuthorized.map((t) => t.id).join(', ')}`)
    }
    if (ownerDependentAuthorized.length > 0) {
      errors.push(`Mission cannot be COMPLETE while OWNER_DEPENDENT acceptance remains: ${ownerDependentAuthorized.map((t) => t.id).join(', ')}`)
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    remainingActionable,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const argIdx = process.argv.indexOf('--register')
  const regPath = argIdx >= 0 && process.argv[argIdx + 1] ? process.argv[argIdx + 1] : 'DAYBIT-EXECUTION-REGISTER.json'
  const raw = fs.readFileSync(regPath, 'utf8')
  const parsed = JSON.parse(raw)
  const result = validateExecutionRegister(parsed)

  if (!result.valid) {
    console.error(`[ExecutionRegister] VALIDATION FAILED (${result.errors.length} error(s)):`)
    for (const err of result.errors) console.error(`  - ${err}`)
    if (result.remainingActionable.length > 0) {
      console.error(`Remaining actionable authorized tasks: ${result.remainingActionable.join(', ')}`)
    }
    process.exit(1)
  }

  console.log(`[ExecutionRegister] VALIDATION PASSED (mission=${parsed.mission.id}, status=${parsed.mission.status})`)
  if (result.remainingActionable.length > 0) {
    console.log(`Remaining actionable tasks: ${result.remainingActionable.join(', ')}`)
  }
}
