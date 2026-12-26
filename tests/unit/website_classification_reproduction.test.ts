import test from 'node:test'
import assert from 'node:assert/strict'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import type { ClassificationType } from '../../src/core/models/classification.model'

test('Website Overview Classification Reproduction Suite', async (t) => {
  const getRenderedClassification = (domain: string, sumClassification?: ClassificationType) => {
    const cleanDomain = domain.toLowerCase().trim()
    const allClassifications = classificationService.getItems()
    const studyResources = studyService.getResources()
    const studyEnabledNames = new Set(
      studyResources.filter((r) => r.isStudyEnabled && !r.deletedAt).map((r) => r.name.toLowerCase().trim())
    )

    const userItem = allClassifications.find((item) => item.name.toLowerCase() === cleanDomain)
    const isStudy = userItem?.category === 'Study' || Boolean(userItem?.isStudy) || studyEnabledNames.has(cleanDomain)
    const effectiveClassification = (isStudy ? 'Study' : (userItem ? userItem.category : (sumClassification || 'Neutral'))) as ClassificationType
    const selectValue = isStudy || effectiveClassification === 'Study' ? 'Study' : effectiveClassification

    return {
      userItem,
      isStudy,
      effectiveClassification,
      selectValue,
      studyEnabledNames: Array.from(studyEnabledNames),
    }
  }

  await t.test('1. Test transitions from fresh state (demo mode)', () => {
    dataModeService.setMode('demo')
    setStoredItem('classification-overrides-demo', {})
    setStoredItem('classification-study-designations-demo', {})
    setStoredItem('classification-history-demo', null)

    console.log('--- Initial State ---')
    let res = getRenderedClassification('youtube.com')
    console.log('Initial youtube.com:', res)

    console.log('\n--- Action: Change to Study ---')
    classificationService.updateCategory('youtube.com', 'Study')
    res = getRenderedClassification('youtube.com')
    console.log('After Study:', res)
    assert.equal(res.selectValue, 'Study')

    console.log('\n--- Action: Change to Productive ---')
    classificationService.updateCategory('youtube.com', 'Productive')
    res = getRenderedClassification('youtube.com')
    console.log('After Productive:', res)

    console.log('\n--- Action: Change to Unproductive ---')
    classificationService.updateCategory('youtube.com', 'Unproductive')
    res = getRenderedClassification('youtube.com')
    console.log('After Unproductive:', res)

    console.log('\n--- Action: Change to Neutral ---')
    classificationService.updateCategory('youtube.com', 'Neutral')
    res = getRenderedClassification('youtube.com')
    console.log('After Neutral:', res)
  })

  await t.test('2. Test transitions in REAL mode', () => {
    dataModeService.setMode('real')
    setStoredItem('classification-overrides', {})
    setStoredItem('classification-study-designations', {})
    setStoredItem('classification-history', null)
    setStoredItem('study-resources', [])

    console.log('\n--- Real Mode Initial State ---')
    let res = getRenderedClassification('youtube.com')
    console.log('Real mode initial:', res)

    console.log('\n--- Real Mode: Change to Study ---')
    classificationService.updateCategory('youtube.com', 'Study')
    res = getRenderedClassification('youtube.com')
    console.log('Real mode after Study:', res)
    assert.equal(res.selectValue, 'Study')

    console.log('\n--- Real Mode: Change to Productive ---')
    classificationService.updateCategory('youtube.com', 'Productive')
    res = getRenderedClassification('youtube.com')
    console.log('Real mode after Productive:', res)

    console.log('\n--- Real Mode: Change to Unproductive ---')
    classificationService.updateCategory('youtube.com', 'Unproductive')
    res = getRenderedClassification('youtube.com')
    console.log('Real mode after Unproductive:', res)
  })
})
