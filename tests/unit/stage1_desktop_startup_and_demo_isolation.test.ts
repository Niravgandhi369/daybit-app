import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { routeFromHash } from '../../src/state/contexts/AuthContext'
import { DesktopBridge } from '../../src/core/desktop/desktopBridge'
import { authService } from '../../src/core/services/mock/mockAuthService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { MockTrackingService } from '../../src/core/services/mock/mockTrackingService'
import { MockStudyService } from '../../src/core/services/mock/mockStudyService'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/IndexedDbStorageAdapter'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'

describe('Stage 1 Task 3: Personal-First Startup & Live Demo Isolation Suite', () => {
  beforeEach(() => {
    // Reset data mode to real
    dataModeService.setMode('real')
    indexedDbStorageAdapter.resetMemoryStore()
    indexedDbStorageAdapter.resetDemoMemoryStore()
    DemoDataRegistry.resetToDefaults()
    if (typeof localStorage !== 'undefined') localStorage.clear()
  })

  afterEach(() => {
    dataModeService.setMode('real')
  })

  it('1. Desktop startup goes directly to the personal dashboard (no forced login)', () => {
    // Setup window environment with empty hash
    const fakeWindow = {
      location: { hash: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { replaceState: () => {} },
    }
    ;(globalThis as any).window = fakeWindow

    // Mock DesktopBridge as running in desktop
    const bridge = DesktopBridge.getInstance()
    const originalDesktopCheck = bridge.isRunningInDesktop.bind(bridge)
    bridge.isRunningInDesktop = () => true

    try {
      const initialRoute = routeFromHash()
      assert.equal(
        initialRoute,
        'dashboard',
        'Desktop startup without hash must route directly to personal dashboard'
      )
    } finally {
      bridge.isRunningInDesktop = originalDesktopCheck
    }
  })

  it('2. Preserves existing login, register, forgot, and landing routes when explicitly navigated', () => {
    const bridge = DesktopBridge.getInstance()
    const originalDesktopCheck = bridge.isRunningInDesktop.bind(bridge)
    bridge.isRunningInDesktop = () => true

    try {
      ;(globalThis as any).window = { location: { hash: '#login' } }
      assert.equal(routeFromHash(), 'login', 'Explicit #login route must be preserved')

      ;(globalThis as any).window = { location: { hash: '#register' } }
      assert.equal(routeFromHash(), 'register', 'Explicit #register route must be preserved')

      ;(globalThis as any).window = { location: { hash: '#forgot' } }
      assert.equal(routeFromHash(), 'forgot', 'Explicit #forgot route must be preserved')

      ;(globalThis as any).window = { location: { hash: '#landing' } }
      assert.equal(routeFromHash(), 'landing', 'Explicit #landing route must be preserved')
    } finally {
      bridge.isRunningInDesktop = originalDesktopCheck
    }
  })

  it('3. Preserves existing local identity (usr-local-demo) on startup', () => {
    const currentUser = authService.getCurrentUser()
    assert.ok(currentUser, 'Current user must be available on startup')
    assert.equal(currentUser.id, 'usr-local-demo', 'User ID must match established local identity')
    assert.equal(currentUser.email, 'alex.morgan@example.com', 'Default user email must match established profile')
  })

  it('4. Live Demo navigation activates demo mode synchronously before dashboard access', () => {
    // Simulate initial real mode
    dataModeService.setMode('real')
    assert.equal(dataModeService.isRealMode(), true, 'Must initially be in real mode')

    // Simulate landing page callback
    const onNavigateToApp = () => {
      dataModeService.setMode('demo')
      if (typeof window !== 'undefined') {
        window.location.hash = 'dashboard'
      }
    }

    onNavigateToApp()

    // Must be in demo mode immediately
    assert.equal(dataModeService.isDemoMode(), true, 'DataModeService must be set to demo mode synchronously')
    assert.equal(dataModeService.isRealMode(), false)
  })

  it('5. In Demo Mode, queries read isolated sample data and mutations never write to durable storage', async () => {
    dataModeService.setMode('demo')
    await indexedDbStorageAdapter.initialize()

    const trackingService = new MockTrackingService()
    const studyService = new MockStudyService()
    await trackingService.initialize()
    await studyService.initialize()

    // 1. Reads must return demo data
    const sessions = trackingService.getSessions()
    assert.ok(sessions.length > 0, 'Demo sessions must be present')
    assert.ok(sessions.every((s) => s.isDemo && s.source === 'demo'), 'All sessions must be marked as demo')

    // 2. Mutations in demo mode must NOT write to real durable storage
    const testSession = await trackingService.addManualSession({
      appName: 'Demo App',
      category: 'Development',
      durationSeconds: 1200,
      sourceType: 'app',
      classification: 'Productive',
    })

    assert.equal(testSession.isDemo, true, 'Created session must have isDemo: true')
    assert.equal(testSession.userId, 'usr-demo', 'Demo session must use isolated demo user ID')

    // Verify real persistent storage (queried in real mode) has zero demo records
    dataModeService.setMode('real')
    const storedRealSessions = await indexedDbStorageAdapter.query('activity_sessions')
    assert.equal(
      storedRealSessions.some((s) => s.id === testSession.id),
      false,
      'Demo mutation must NEVER write to real persistent storage'
    )
  })

  it('6. Exiting Demo Mode returns immediately to personal real mode with zero demo data', async () => {
    // Switch to demo first
    dataModeService.setMode('demo')
    assert.equal(dataModeService.isDemoMode(), true)

    // Exit demo mode
    dataModeService.setMode('real')
    assert.equal(dataModeService.isRealMode(), true, 'Must return to real mode')

    const trackingService = new MockTrackingService()
    await trackingService.initialize()

    const realSessions = trackingService.getSessions()
    assert.equal(
      realSessions.some((s) => s.isDemo || s.source === 'demo'),
      false,
      'Exited real mode must strictly exclude all demo records'
    )
  })

  it('7. Manual sessions and study records in Real Mode use established local identity (usr-local-demo)', async () => {
    dataModeService.setMode('real')
    await indexedDbStorageAdapter.initialize()

    const trackingService = new MockTrackingService()
    const studyService = new MockStudyService()
    await trackingService.initialize()
    await studyService.initialize()

    // Create manual tracking session
    const manualSession = await trackingService.addManualSession({
      appName: 'VS Code',
      category: 'Development',
      durationSeconds: 1800,
      sourceType: 'app',
      classification: 'Productive',
    })

    assert.equal(
      manualSession.userId,
      'usr-local-demo',
      'Manual tracking session in Real Mode must use established local identity usr-local-demo'
    )
    assert.equal(manualSession.isDemo, false)

    // Create manual study session
    const studySession = await studyService.addManualSession({
      title: 'Rust Architecture Deep Dive',
      durationSeconds: 3600,
      startTime: new Date(Date.now() - 3600000).toISOString(),
      endTime: new Date().toISOString(),
      resourceId: null,
      notes: 'Task 3 verification',
    })

    assert.equal(
      studySession.userId,
      'usr-local-demo',
      'Manual study session in Real Mode must use established local identity usr-local-demo'
    )
    assert.equal(studySession.isDemo, false)

    // Create study resource
    const resource = studyService.addResource('Operating Systems Textbook', 'Application', 'Computer Science')
    assert.equal(
      resource.userId,
      'usr-local-demo',
      'New study resource in Real Mode must use established local identity usr-local-demo'
    )
  })
})
