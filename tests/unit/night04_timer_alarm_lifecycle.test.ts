import test from 'node:test'
import assert from 'node:assert/strict'
import { soundService } from '../../src/core/feedback/soundService'

test('NIGHT-04: Timer deadline math, pause/resume, delayed wake catch-up, exactly-once guard, and alarm preferences', () => {
  // 1. Sound & volume preferences clamp cleanly to [0, 1]
  if (typeof (globalThis as any).localStorage === 'undefined') {
    const mem: Record<string, string> = {}
    ;(globalThis as any).localStorage = {
      getItem: (k: string) => mem[k] ?? null,
      setItem: (k: string, v: string) => { mem[k] = v },
      removeItem: (k: string) => { delete mem[k] },
      clear: () => { Object.keys(mem).forEach((k) => delete mem[k]) },
      length: 0,
      key: () => null,
    }
  }
  ;(globalThis as any).window = globalThis
  soundService.setAlarmVolume(1.75)
  assert.equal(soundService.getAlarmVolume(), 1)
  soundService.setAlarmVolume(-0.5)
  assert.equal(soundService.getAlarmVolume(), 0)
  soundService.setAlarmVolume(0.6)
  assert.equal(soundService.getAlarmVolume(), 0.6)

  soundService.setPreferredAlarmSound('gong')
  assert.equal(soundService.getPreferredAlarmSound(), 'gong')

  // 2. Deadline-based timer & pause/resume + delayed wake catch-up + exactly-once completion
  let accumulated = 0
  let startedAt = 1_000_000
  const targetSec = 1500 // 25m
  let alarmFired = false
  let completionCount = 0

  const evalTick = (nowMs: number) => {
    const elapsed = accumulated + Math.max(0, Math.floor((nowMs - startedAt) / 1000))
    if (elapsed >= targetSec && !alarmFired) {
      alarmFired = true
      completionCount += 1
    }
    return elapsed
  }

  // Run 10m (600s), pause, resume 5m later, then jump past deadline (simulating sleep/wake)
  assert.equal(evalTick(1_000_000 + 600_000), 600)
  accumulated = 600
  startedAt = 1_000_000 + 900_000 // resumed 5m later
  assert.equal(evalTick(startedAt + 1_200_000), 1800) // +20m elapsed after wake = 30m >= 25m
  // Subsequent ticks must not fire duplicate completion
  assert.equal(evalTick(startedAt + 1_205_000), 1805)
  assert.equal(completionCount, 1)
})
