import test from 'node:test'
import assert from 'node:assert/strict'
import { validateExecutionRegister } from '../../scripts/validate-execution-register.mjs'

function makeBaseRegister() {
  return {
    schemaVersion: '1.0.0',
    mission: {
      id: 'M-1',
      title: 'Test',
      outcome: 'Test',
      status: 'COMPLETE',
      requiredDeliverableIds: ['T-1'],
    },
    authorizedQueue: [
      {
        id: 'T-1',
        requirementRef: 'REQ-1',
        missionRef: 'M-1',
        scopeAuthorization: 'AUTHORIZED',
        intendedOutcome: 'Outcome',
        concreteDeliverable: 'Deliverable',
        priority: 'P0',
        dependencies: [],
        status: 'VERIFIED',
        acceptanceCriteria: ['Pass'],
        evidenceReferences: ['tests/unit/a.test.ts PASS'],
        remainingLimitations: 'None',
        nextAction: 'None',
      },
    ],
    futureBacklog: [
      {
        id: 'FUT-1',
        requirementRef: 'REQ-F',
        missionRef: 'FUTURE',
        scopeAuthorization: 'OUTSIDE_CURRENT_MISSION',
        intendedOutcome: 'Future',
        concreteDeliverable: 'Future',
        priority: 'P3',
        dependencies: [],
        status: 'OUTSIDE_SCOPE',
        acceptanceCriteria: ['Future'],
        evidenceReferences: [],
        remainingLimitations: 'Future stage',
        nextAction: 'Wait',
      },
    ],
    completedHistorical: [],
    deferred: [],
  }
}

test('A & K: Fully satisfied mission passes and reuses valid evidence', () => {
  const res = validateExecutionRegister(makeBaseRegister())
  assert.equal(res.valid, true)
})

test('B: Mission with actionable PENDING or IMPLEMENTED task cannot pass as COMPLETE', () => {
  const reg = makeBaseRegister()
  reg.authorizedQueue[0].status = 'PENDING'
  assert.equal(validateExecutionRegister(reg).valid, false)

  reg.authorizedQueue[0].status = 'IMPLEMENTED'
  assert.equal(validateExecutionRegister(reg).valid, false)
})

test('C: VERIFIED task without evidenceReferences, incomplete criteria, or placeholder evidence is rejected', () => {
  const reg = makeBaseRegister()
  reg.authorizedQueue[0].evidenceReferences = []
  assert.equal(validateExecutionRegister(reg).valid, false)

  const regPlaceholder = makeBaseRegister()
  regPlaceholder.authorizedQueue[0].evidenceReferences = ['TODO']
  assert.equal(validateExecutionRegister(regPlaceholder).valid, false)

  const regIncomplete = makeBaseRegister()
  regIncomplete.authorizedQueue[0].acceptanceCriteria = ['Criterion 1', 'Criterion 2']
  regIncomplete.authorizedQueue[0].evidenceReferences = ['Only 1 evidence']
  assert.equal(validateExecutionRegister(regIncomplete).valid, false)
})

test('D: Unjustified deferral (quota/effort) is rejected', () => {
  const reg = makeBaseRegister()
  reg.mission.status = 'PARTIAL'
  reg.deferred.push({
    ...reg.authorizedQueue[0],
    id: 'DEF-BAD',
    status: 'DEFERRED',
    remainingLimitations: 'Deferred due to quota exhaustion',
  })
  assert.equal(validateExecutionRegister(reg).valid, false)
})

test('E & I: Documented BLOCKED and OWNER_DEPENDENT tasks are represented cleanly under PARTIAL/READY_FOR_OWNER_ACCEPTANCE', () => {
  const reg = makeBaseRegister()
  reg.mission.status = 'READY_FOR_OWNER_ACCEPTANCE'
  reg.authorizedQueue.push({
    ...reg.authorizedQueue[0],
    id: 'T-OWN',
    status: 'OWNER_DEPENDENT',
    remainingLimitations: 'Requires physical Windows tray test',
    nextAction: 'Owner verifies tray audio',
  })
  assert.equal(validateExecutionRegister(reg).valid, true)

  reg.authorizedQueue.push({
    ...reg.authorizedQueue[0],
    id: 'T-BLK',
    status: 'BLOCKED',
    remainingLimitations: 'Missing external cert',
    nextAction: 'Provide cert',
  })
  reg.mission.status = 'BLOCKED'
  assert.equal(validateExecutionRegister(reg).valid, true)
})

test('F & J: Quota interruption preserves IN_PROGRESS/PENDING resumable work with nextAction', () => {
  const reg = makeBaseRegister()
  reg.mission.status = 'INTERRUPTED'
  reg.authorizedQueue[0].status = 'IN_PROGRESS'
  reg.authorizedQueue[0].nextAction = 'Resume step 3'
  const res = validateExecutionRegister(reg)
  assert.equal(res.valid, true)
  assert.deepEqual(res.remainingActionable, ['T-1 (IN_PROGRESS)'])
})

test('G: Future roadmap task cannot be marked automatically executable (PENDING)', () => {
  const reg = makeBaseRegister()
  reg.futureBacklog[0].status = 'PENDING'
  assert.equal(validateExecutionRegister(reg).valid, false)
})

test('H: Duplicate IDs, invalid dependencies, and improperly closed dependent tasks are detected', () => {
  const reg = makeBaseRegister()
  reg.authorizedQueue.push({ ...reg.authorizedQueue[0], id: 'T-1' })
  assert.equal(validateExecutionRegister(reg).valid, false)

  const reg2 = makeBaseRegister()
  reg2.authorizedQueue[0].dependencies = ['MISSING-ID']
  assert.equal(validateExecutionRegister(reg2).valid, false)

  const regDep = makeBaseRegister()
  regDep.mission.status = 'PARTIAL'
  regDep.authorizedQueue.push({
    ...regDep.authorizedQueue[0],
    id: 'T-2',
    dependencies: ['T-1'],
    status: 'VERIFIED',
  })
  regDep.authorizedQueue[0].status = 'PENDING'
  assert.equal(validateExecutionRegister(regDep).valid, false)
})

test('L: Missing required deliverable ID (or silent removal to futureBacklog) is rejected', () => {
  const reg = makeBaseRegister()
  reg.mission.requiredDeliverableIds = ['T-1', 'T-MISSING']
  assert.equal(validateExecutionRegister(reg).valid, false)
})

test('M: criteriaEvidence rejects missing or placeholder criterion mapping', () => {
  const reg = makeBaseRegister()
  const verifiedTask = reg.authorizedQueue[0] as Record<string, unknown>
  verifiedTask.criteriaEvidence = [{ criterion: 'Pass', evidence: 'TBD' }]
  assert.equal(validateExecutionRegister(reg).valid, false)

  verifiedTask.criteriaEvidence = [{ criterion: 'Pass', evidence: 'tests/unit/a.test.ts PASS' }]
  assert.equal(validateExecutionRegister(reg).valid, true)
})
