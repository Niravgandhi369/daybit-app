import test from 'node:test'
import assert from 'node:assert/strict'
import { studyService } from '../../src/core/services/mock/mockStudyService'

test('Designated Study Resources Management Suite', async (t) => {
  await t.test('1. Adding an Application study resource', () => {
    const testAppName = `TestApp-${Date.now()}`
    const res = studyService.addResource(testAppName, 'Application', 'Computer Science')
    assert.ok(res.id, 'Created resource must have an id')
    assert.strictEqual(res.name, testAppName)
    assert.strictEqual(res.type, 'Application')
    assert.strictEqual(res.category, 'Computer Science')
    assert.strictEqual(res.isStudyEnabled, true)

    const activeList = studyService.getResources()
    const found = activeList.find((r) => r.id === res.id)
    assert.ok(found, 'Added resource must be returned in active resources list')
  })

  await t.test('2. Adding a Website domain study resource', () => {
    const testDomain = `learning-${Date.now()}.org`
    const res = studyService.addResource(testDomain, 'Website', 'Online Learning')
    assert.ok(res.id, 'Created domain resource must have an id')
    assert.strictEqual(res.name, testDomain)
    assert.strictEqual(res.type, 'Website')
    assert.strictEqual(res.category, 'Online Learning')
    assert.strictEqual(res.isStudyEnabled, true)

    const activeList = studyService.getResources()
    const found = activeList.find((r) => r.id === res.id)
    assert.ok(found, 'Added domain must be present in active resources list')
  })

  await t.test('3. Removing (deleting) a study resource by id', () => {
    const tempName = `ToDelete-${Date.now()}`
    const res = studyService.addResource(tempName, 'Application', 'Temp')
    assert.ok(studyService.getResources().some((r) => r.id === res.id))

    // Remove the resource
    studyService.deleteResource(res.id)

    // Active resources list must no longer include the deleted resource
    const activeListAfter = studyService.getResources()
    assert.strictEqual(
      activeListAfter.some((r) => r.id === res.id),
      false,
      'Deleted resource must no longer appear in active getResources() list'
    )

    // IncludeDeleted option still finds it with a deletedAt timestamp
    const allResources = studyService.getResources({ includeDeleted: true })
    const softDeleted = allResources.find((r) => r.id === res.id)
    assert.ok(softDeleted, 'Soft deleted resource must be retained in audit store')
    assert.ok(softDeleted.deletedAt, 'Soft deleted resource must have deletedAt timestamp')
  })

  await t.test('4. Toggling study resource enabled/disabled state', () => {
    const toggleName = `ToToggle-${Date.now()}`
    const res = studyService.addResource(toggleName, 'Website', 'Practice')
    assert.strictEqual(res.isStudyEnabled, true)

    studyService.toggleResource(res.id, false)
    let found = studyService.getResources().find((r) => r.id === res.id)
    assert.strictEqual(found?.isStudyEnabled, false, 'Resource must be disabled after toggle(false)')

    studyService.toggleResource(res.id, true)
    found = studyService.getResources().find((r) => r.id === res.id)
    assert.strictEqual(found?.isStudyEnabled, true, 'Resource must be re-enabled after toggle(true)')
  })

  await t.test('5. Duplicate resource handling re-enables rather than duplicating', () => {
    const dupName = `DupTest-${Date.now()}`
    const res1 = studyService.addResource(dupName, 'Application', 'Algorithms')
    studyService.toggleResource(res1.id, false)

    // Adding same resource name (case-insensitive)
    const res2 = studyService.addResource(dupName.toUpperCase(), 'Application', 'Algorithms')
    assert.strictEqual(res1.id, res2.id, 'Re-adding identical resource must preserve existing id')
    assert.strictEqual(res2.isStudyEnabled, true, 'Re-adding existing resource must set isStudyEnabled to true')

    const count = studyService.getResources().filter((r) => r.name.toLowerCase() === dupName.toLowerCase()).length
    assert.strictEqual(count, 1, 'Must not create duplicate rows for the same resource name')
  })
})
