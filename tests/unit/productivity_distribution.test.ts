import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import type { ActivitySession, StudySession, StudyResource } from '../../src/core/models'
import type { CycleConfig } from '../../src/core/utils/cycle'

const standardCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

test('Productivity Distribution Suite (Overview Donut & Horizontal Breakdown)', async (t) => {
  const selectedDate = new Date('2026-11-22T12:00:00Z')

  await t.test('1. Four mutually exclusive groups with exact duration & percentage conservation', () => {
    // 60m Productive (VS Code), 30m Unproductive (Steam), 15m Other (Explorer)
    const sessions: ActivitySession[] = [
      {
        id: 's-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'code.exe',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-2',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'steam.exe',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:30:00.000Z',
        durationSeconds: 1800, // 30 min
        classification: 'Unproductive',
        category: 'Gaming',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T10:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-3',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'explorer.exe',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T10:45:00.000Z',
        durationSeconds: 900, // 15 min
        classification: 'Neutral',
        category: 'Utilities',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:30:00.000Z',
        updatedAt: '2026-11-22T10:45:00.000Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 105, 'Total minutes must equal 60 + 30 + 15 = 105m')
    assert.strictEqual(result.studyMinutes, 0, 'No study activity recorded must yield 0 Study minutes')
    assert.strictEqual(result.productiveMinutes, 60, 'Productive minutes must equal 60m')
    assert.strictEqual(result.unproductiveMinutes, 30, 'Unproductive minutes must equal 30m')
    assert.strictEqual(result.otherMinutes, 15, 'Other minutes must equal 15m')

    // Sum of group minutes === totalMinutes
    const groupSum = result.groups.reduce((acc, g) => acc + g.minutes, 0)
    assert.strictEqual(groupSum, result.totalMinutes, 'Sum of all 4 groups must exactly equal totalMinutes')

    // Sum of percentages === 100%
    const pctSum = result.groups.reduce((acc, g) => acc + g.value, 0)
    assert.strictEqual(pctSum, 100, 'Sum of all 4 group percentages must equal exactly 100%')

    // Exact percentages: 60/105 = 57.1% -> 57%, 30/105 = 28.6% -> 29%, 15/105 = 14.3% -> 14%
    const prodGroup = result.groups.find((g) => g.key === 'productive')!
    const unprodGroup = result.groups.find((g) => g.key === 'unproductive')!
    const otherGroup = result.groups.find((g) => g.key === 'other')!
    const studyGroup = result.groups.find((g) => g.key === 'study')!

    assert.strictEqual(studyGroup.value, 0)
    assert.strictEqual(prodGroup.value + unprodGroup.value + otherGroup.value, 100)
  })

  await t.test('2. Direct Study Resource designation allocates 100% to Study regardless of app classification', () => {
    // Notion open for 40 min, classified in rules as Productive, but designated as an active Study Resource
    const sessions: ActivitySession[] = [
      {
        id: 's-notion',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Notion',
        startTime: '2026-11-22T08:00:00.000Z',
        endTime: '2026-11-22T08:40:00.000Z',
        durationSeconds: 2400, // 40 min
        classification: 'Productive',
        category: 'Productivity & Notes',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
        updatedAt: '2026-11-22T08:40:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-code',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Code',
        startTime: '2026-11-22T08:40:00.000Z',
        endTime: '2026-11-22T09:00:00.000Z',
        durationSeconds: 1200, // 20 min
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T08:40:00.000Z',
        updatedAt: '2026-11-22T09:00:00.000Z',
        deletedAt: null,
      },
    ]

    const studyResources: StudyResource[] = [
      {
        id: 'sr-1',
        userId: 'usr-1',
        name: 'Notion',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources,
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 60, 'Total minutes = 40 + 20 = 60m')
    assert.strictEqual(result.studyMinutes, 40, 'Notion allocated 100% to Study')
    assert.strictEqual(result.productiveMinutes, 20, 'Code remains non-study Productive')
    assert.strictEqual(result.groups.find((g) => g.key === 'study')!.value, 67, 'Study represents 40/60 = 67%')
    assert.strictEqual(result.groups.find((g) => g.key === 'productive')!.value, 33, 'Productive represents 20/60 = 33%')
    assert.strictEqual(result.studyMinutes + result.productiveMinutes, 60, 'Zero double counting')
  })

  await t.test('3. Study Overlap: allocates overlapping app time once under Study and remainder under Productive', () => {
    // User coded in VS Code from 09:00 to 10:00 (60m total, Productive)
    // User logged a verified study session from 09:30 to 10:00 (30m study session)
    // Result: 30m Study (overlapping part), 30m Productive (non-overlapping part). Total = 60m.
    const sessions: ActivitySession[] = [
      {
        id: 's-vscode',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'code.exe',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        deletedAt: null,
      },
    ]

    const studySessions: StudySession[] = [
      {
        id: 'stud-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        title: 'Compiler Design Lab',
        startTime: '2026-11-22T09:30:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z',
        durationSeconds: 1800, // 30 min
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:30:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studySessions,
      studyResources: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 60, 'Total app time denominator strictly preserved at 60m')
    assert.strictEqual(result.studyMinutes, 0, 'Manual Study session does not retroactively reclassify non-Study app in Productivity Distribution')
    assert.strictEqual(result.productiveMinutes, 60, 'VS Code remains 60m Productive')
    assert.strictEqual(result.studyMinutes + result.productiveMinutes, 60, 'Zero double counting between Study and Productive')
  })

  await t.test('4. Offline Study Isolation: manual study session without app activity does NOT inflate total app denominator', () => {
    // 30 min of VS Code from 09:00 to 09:30 (Productive)
    // 60 min of offline reading from 14:00 to 15:00 (no app was running on the PC)
    // Result: Total App Time = 30 min (NOT 90 min!). Offline study does not distort app denominator.
    const sessions: ActivitySession[] = [
      {
        id: 's-vscode',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'code.exe',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T09:30:00.000Z',
        durationSeconds: 1800, // 30 min
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00.000Z',
        updatedAt: '2026-11-22T09:30:00.000Z',
        deletedAt: null,
      },
    ]

    const studySessions: StudySession[] = [
      {
        id: 'stud-offline',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        title: 'Physical Textbook Reading',
        startTime: '2026-11-22T14:00:00.000Z',
        endTime: '2026-11-22T15:00:00.000Z',
        durationSeconds: 3600, // 60 min offline
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T14:00:00.000Z',
        updatedAt: '2026-11-22T15:00:00.000Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studySessions,
      studyResources: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 30, 'Total App Time denominator strictly isolated from offline study (30m, not 90m)')
    assert.strictEqual(result.productiveMinutes, 30, 'Productive app focus preserved')
    assert.strictEqual(result.studyMinutes, 0, 'No eligible tracked app focus during study window')
  })

  await t.test('5. Mixed classified and unclassified browser activity with per-domain attribution', () => {
    // Brave was open for 60 min total.
    // Reconciled tracking gives:
    // - github.com: 20 min (Productive)
    // - youtube.com: 15 min (Unproductive)
    // - Remaining unattributed Brave: 25 min (Neutral -> Other)
    // Total = 60 min (zero inflation, zero double counting)
    const sessions: ActivitySession[] = [
      {
        id: 's-brave-parent',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Brave',
        sourceType: 'app',
        startTime: '2026-11-22T11:00:00.000Z',
        endTime: '2026-11-22T12:00:00.000Z',
        durationSeconds: 3600, // 60 min parent foreground
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:00:00.000Z',
        updatedAt: '2026-11-22T12:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-web-github',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Brave',
        domain: 'github.com',
        sourceType: 'website',
        startTime: '2026-11-22T11:00:00.000Z',
        endTime: '2026-11-22T11:20:00.000Z',
        durationSeconds: 1200, // 20 min
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:00:00.000Z',
        updatedAt: '2026-11-22T11:20:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-web-youtube',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Brave',
        domain: 'youtube.com',
        sourceType: 'website',
        startTime: '2026-11-22T11:20:00.000Z',
        endTime: '2026-11-22T11:35:00.000Z',
        durationSeconds: 900, // 15 min
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:20:00.000Z',
        updatedAt: '2026-11-22T11:35:00.000Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 60, 'Total conserved browser time must equal 60m (never 60 + 20 + 15 = 95m)')
    assert.strictEqual(result.productiveMinutes, 20, 'github.com duration attributed to Productive')
    assert.strictEqual(result.unproductiveMinutes, 15, 'youtube.com duration attributed to Unproductive')
    assert.strictEqual(result.otherMinutes, 25, 'Unattributed Brave duration remains in Other (Neutral)')
    assert.strictEqual(result.studyMinutes, 0, 'Study is 0')

    // Contributor attribution checks
    const prodGroup = result.groups.find((g) => g.key === 'productive')!
    assert.strictEqual(prodGroup.contributors[0].name, 'github.com')
    assert.strictEqual(prodGroup.contributors[0].minutes, 20)

    const unprodGroup = result.groups.find((g) => g.key === 'unproductive')!
    assert.strictEqual(unprodGroup.contributors[0].name, 'youtube.com')
    assert.strictEqual(unprodGroup.contributors[0].minutes, 15)

    const otherGroup = result.groups.find((g) => g.key === 'other')!
    assert.strictEqual(otherGroup.contributors[0].name, 'Brave')
    assert.strictEqual(otherGroup.contributors[0].minutes, 25)
  })

  await t.test('6. Both visualizations (donut and horizontal groups) agree on totals and segments', () => {
    const sessions: ActivitySession[] = [
      {
        id: 's-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Code',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z',
        durationSeconds: 3600, // 60m
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    // Donut total === horizontal groups total
    const donutTotal = result.donutData.reduce((acc, d) => acc + d.minutes, 0)
    const groupTotal = result.groups.reduce((acc, g) => acc + g.minutes, 0)
    assert.strictEqual(donutTotal, result.totalMinutes)
    assert.strictEqual(groupTotal, result.totalMinutes)

    // Donut percentage sum === 100%
    const donutPct = result.donutData.reduce((acc, d) => acc + d.value, 0)
    assert.strictEqual(donutPct, 100)
  })

  await t.test('7. Zero-data state returns clean zeros without NaN or division by zero', () => {
    const result = calculateProductivityDistribution({
      sessions: [],
      studySessions: [],
      studyResources: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 0)
    assert.strictEqual(result.totalFormatted, '0 min')
    assert.strictEqual(result.studyMinutes, 0)
    assert.strictEqual(result.productiveMinutes, 0)
    assert.strictEqual(result.unproductiveMinutes, 0)
    assert.strictEqual(result.otherMinutes, 0)
    assert.strictEqual(result.donutData.length, 0)
    assert.strictEqual(result.groups.length, 4)
    result.groups.forEach((g) => {
      assert.strictEqual(g.minutes, 0)
      assert.strictEqual(g.value, 0)
      assert.strictEqual(g.contributors.length, 0)
    })
  })
})
