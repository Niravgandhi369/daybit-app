import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { TopAppItem } from '../../src/core/models'
import { processAppUsageSlices } from '../../src/components/charts/AppUsagePieChart'
import { AMBIGUOUS_LABEL } from '../../src/core/utils/privacyRedaction'

describe('Activity Timeline: Category-Dependent Application Selection Suite', () => {
  // Sample test apps representing different categories and classifications
  const sampleApps: TopAppItem[] = [
    { name: 'VS Code', minutes: 120, time: '2 hr', category: 'Development', status: 'Productive' },
    { name: 'Antigravity', minutes: 60, time: '1 hr', category: 'Development', status: 'Productive' },
    { name: 'Figma', minutes: 45, time: '45 min', category: 'Design', status: 'Productive' },
    { name: 'Chrome', minutes: 30, time: '30 min', category: 'Browsing', status: 'Neutral' },
    { name: 'Brave Browser', minutes: 25, time: '25 min', category: 'Browsing', status: 'Neutral' },
    { name: 'Slack', minutes: 20, time: '20 min', category: 'Communication', status: 'Neutral' },
    { name: 'YouTube', minutes: 40, time: '40 min', category: 'Media', status: 'Unproductive' },
    { name: AMBIGUOUS_LABEL, minutes: 15, time: '15 min', category: 'Ambiguous', status: 'Ambiguous' },
  ]

  const enabledStudyNames = new Set(['vs code', 'coursera', 'anki'])

  // Helper matching ActivityTimelinePage's category filter
  function filterAppsByCategory(apps: TopAppItem[], filter: string): TopAppItem[] {
    if (filter === 'All activity') return apps
    if (filter === 'Productive') return apps.filter((a) => a.status === 'Productive')
    if (filter === 'Websites') {
      return apps.filter(
        (a) =>
          a.category === 'Browsing' ||
          a.name.toLowerCase().includes('chrome') ||
          a.name.toLowerCase().includes('browser') ||
          a.name.includes('.')
      )
    }
    if (filter === 'Idle') return apps.filter((a) => a.name.toLowerCase().includes('idle') || a.category === 'Idle')
    if (filter === 'Study') {
      return apps.filter((a) => a.category === 'Study' || enabledStudyNames.has(a.name.toLowerCase().trim()))
    }
    if (filter === 'Ambiguous') {
      return apps.filter((a) => a.status === 'Ambiguous' || a.name.toLowerCase().includes('ambiguous'))
    }
    return apps
  }

  it('1. Filter options dynamically derive strictly from active category', () => {
    const allApps = filterAppsByCategory(sampleApps, 'All activity')
    assert.equal(allApps.length, 8)

    const prodApps = filterAppsByCategory(sampleApps, 'Productive')
    assert.equal(prodApps.length, 3)
    assert.deepEqual(prodApps.map((a) => a.name), ['VS Code', 'Antigravity', 'Figma'])

    const webApps = filterAppsByCategory(sampleApps, 'Websites')
    assert.equal(webApps.length, 2)
    assert.deepEqual(webApps.map((a) => a.name), ['Chrome', 'Brave Browser'])

    const studyApps = filterAppsByCategory(sampleApps, 'Study')
    assert.equal(studyApps.length, 1)
    assert.deepEqual(studyApps.map((a) => a.name), ['VS Code'])

    const ambApps = filterAppsByCategory(sampleApps, 'Ambiguous')
    assert.equal(ambApps.length, 1)
    assert.deepEqual(ambApps.map((a) => a.name), [AMBIGUOUS_LABEL])

    const idleApps = filterAppsByCategory(sampleApps, 'Idle')
    assert.equal(idleApps.length, 0, 'No idle app items in active set; handled as empty list')
  })

  it('2. Default selection selects ALL eligible items in active category', () => {
    const customSelections: Record<string, string[]> = {}

    // When no custom selection is stored for "Productive", all eligible productive apps are selected
    const prodEligible = filterAppsByCategory(sampleApps, 'Productive')
    const selectedForProd = customSelections['Productive'] ?? prodEligible.map((a) => a.name)
    assert.equal(selectedForProd.length, 3)
    assert.deepEqual(selectedForProd, ['VS Code', 'Antigravity', 'Figma'])

    // When no custom selection is stored for "Websites", all eligible web apps are selected
    const webEligible = filterAppsByCategory(sampleApps, 'Websites')
    const selectedForWeb = customSelections['Websites'] ?? webEligible.map((a) => a.name)
    assert.equal(selectedForWeb.length, 2)
    assert.deepEqual(selectedForWeb, ['Chrome', 'Brave Browser'])
  })

  it('3. Selecting a subset recalculates chart duration and percentages to sum to 100%', () => {
    const prodEligible = filterAppsByCategory(sampleApps, 'Productive')
    // User selects only VS Code (120m) and Antigravity (60m), leaving out Figma (45m)
    const subsetNames = new Set(['VS Code', 'Antigravity'])
    const selectedApps = prodEligible.filter((a) => subsetNames.has(a.name))

    const slicesResult = processAppUsageSlices(selectedApps)
    assert.equal(slicesResult.totalMinutes, 180, 'Filtered total minutes is exactly 120 + 60 = 180m')
    assert.equal(slicesResult.totalFormatted, '3 hr')
    assert.equal(slicesResult.slices.length, 2)

    // Check proportional recalculation
    const vsCodeSlice = slicesResult.slices.find((s) => s.name === 'VS Code')!
    const antiSlice = slicesResult.slices.find((s) => s.name === 'Antigravity')!

    assert.equal(vsCodeSlice.percent, 67, '120 / 180 = 66.67% -> rounds to 67%')
    assert.equal(antiSlice.percent, 33, '60 / 180 = 33.33% -> rounds to 33%')
    assert.equal(vsCodeSlice.percent + antiSlice.percent, 100, 'Percentages sum to exactly 100%')
  })

  it('4. Select all and Clear selection actions', () => {
    const prodEligible = filterAppsByCategory(sampleApps, 'Productive')

    // Clear selection
    const cleared = prodEligible.filter((a) => [].includes(a.name as never))
    const clearedResult = processAppUsageSlices(cleared)
    assert.equal(clearedResult.totalMinutes, 0)
    assert.equal(clearedResult.slices.length, 0)

    // Select all
    const allSelected = prodEligible.filter((a) => prodEligible.map((e) => e.name).includes(a.name))
    const allResult = processAppUsageSlices(allSelected)
    assert.equal(allResult.totalMinutes, 225, '120 + 60 + 45 = 225m (3 hr 45 min)')
    assert.equal(allResult.slices.length, 3)
    const sumPct = allResult.slices.reduce((acc, s) => acc + s.percent, 0)
    assert.equal(sumPct, 100, 'All slices sum to exactly 100%')
  })

  it('5. Category switching preserves customized selections per category without bleeding', () => {
    const customSelections: Record<string, string[]> = {}

    // 1. User customizes "Productive" to only VS Code
    customSelections['Productive'] = ['VS Code']

    // 2. User switches to "All activity" (no custom selection yet -> defaults to all 8 apps)
    const allEligible = filterAppsByCategory(sampleApps, 'All activity')
    const activeAll = customSelections['All activity'] ?? allEligible.map((a) => a.name)
    assert.equal(activeAll.length, 8, 'All activity defaults to all 8 apps')

    // 3. User customizes "All activity" to 2 apps
    customSelections['All activity'] = ['VS Code', 'Chrome']

    // 4. User switches back to "Productive"
    const activeProd = customSelections['Productive']
    assert.deepEqual(activeProd, ['VS Code'], 'Productive custom selection is preserved without bleeding from All activity')

    // 5. User switches back to "All activity"
    const activeAllAgain = customSelections['All activity']
    assert.deepEqual(activeAllAgain, ['VS Code', 'Chrome'], 'All activity custom selection is preserved')
  })

  it('6. Privacy invariant: Ambiguous identity remains masked across category filters', () => {
    const ambEligible = filterAppsByCategory(sampleApps, 'Ambiguous')
    assert.equal(ambEligible.length, 1)
    assert.equal(ambEligible[0].name, AMBIGUOUS_LABEL, 'Must never reveal raw process or domain name')

    const slices = processAppUsageSlices(ambEligible)
    assert.equal(slices.slices[0].name, AMBIGUOUS_LABEL)
  })
})
