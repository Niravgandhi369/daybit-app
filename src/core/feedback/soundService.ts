/**
 * Daybit Web Audio API Sound Service
 *
 * Implements synthetic audio tones for session alarms and goal completion feedback.
 * - Zero third-party audio libraries or paid dependencies.
 * - Uses browser-native AudioContext for latency-free, cross-platform audio.
 * - Supports user preferences, global sound toggle, and safe no-ops in headless environments.
 */

import { dataModeService } from '../services/dataModeService'

export type AlarmSoundType = 'chime' | 'pulse' | 'bell' | 'gong'

export interface SoundOption {
  id: AlarmSoundType
  label: string
  description: string
}

export const ALARM_SOUND_OPTIONS: SoundOption[] = [
  { id: 'chime', label: 'Gentle Chime', description: 'Harmonic ascending chime with soft decay' },
  { id: 'pulse', label: 'Digital Pulse', description: 'Crisp dual-tone rhythmic electronic pulse' },
  { id: 'bell', label: 'Calm Bell', description: 'Resonant bell tone with acoustic overtones' },
  { id: 'gong', label: 'Deep Gong', description: 'Warm low-frequency gong with sustained decay' },
]

class SoundService {
  private audioCtx: AudioContext | null = null
  private alarmLoopInterval: number | null = null
  private testAlarmTimeout: number | null = null
  private listeners: Array<(enabled: boolean) => void> = []

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (AudioContextClass) {
        this.audioCtx = new AudioContextClass()
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {
        // User interaction required to resume audio context in some browsers
      })
    }
    return this.audioCtx
  }

  private getModeKey(base: string): string {
    return dataModeService.isDemoMode() ? `${base}-demo` : base
  }

  isSoundEnabled(): boolean {
    if (typeof window === 'undefined') return false
    const val = localStorage.getItem(this.getModeKey('daybit-sound-enabled'))
    return val === null ? true : val === 'true'
  }

  getAlarmVolume(): number {
    if (typeof window === 'undefined') return 0.8
    const raw = localStorage.getItem(this.getModeKey('daybit-alarm-volume'))
    if (raw === null) return 0.8
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0.8
  }

  setAlarmVolume(volume: number): void {
    if (typeof window === 'undefined') return
    const clamped = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0.8))
    localStorage.setItem(this.getModeKey('daybit-alarm-volume'), String(clamped))
  }

  getPreferredAlarmSound(): AlarmSoundType {
    if (typeof window === 'undefined') return 'chime'
    const raw = localStorage.getItem(this.getModeKey('daybit-alarm-sound'))
    if (raw === 'chime' || raw === 'pulse' || raw === 'bell' || raw === 'gong') {
      return raw
    }
    return 'chime'
  }

  setPreferredAlarmSound(sound: AlarmSoundType): void {
    if (typeof window === 'undefined') return
    localStorage.setItem(this.getModeKey('daybit-alarm-sound'), sound)
  }

  setSoundEnabled(enabled: boolean): void {
    if (typeof window === 'undefined') return
    localStorage.setItem(this.getModeKey('daybit-sound-enabled'), String(enabled))
    if (!enabled) {
      this.stopAlarmLoop()
      this.stopTestAlarm()
    }
    this.listeners.forEach((l) => l(enabled))
  }

  subscribe(listener: (enabled: boolean) => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  /**
   * Plays a single instance of the designated alarm tone.
   */
  playAlarm(soundType: AlarmSoundType = 'chime', volumeOverride?: number): void {
    if (!this.isSoundEnabled()) return
    const ctx = this.getAudioContext()
    if (!ctx) return

    try {
      const now = ctx.currentTime
      const volume = volumeOverride !== undefined
        ? Math.min(1, Math.max(0, volumeOverride))
        : this.getAlarmVolume()
      if (volume <= 0) return

      const masterGain = ctx.createGain()
      masterGain.gain.setValueAtTime(volume, now)
      masterGain.connect(ctx.destination)

      switch (soundType) {
        case 'pulse':
          this.synthesizePulse(ctx, now, masterGain)
          break
        case 'bell':
          this.synthesizeBell(ctx, now, masterGain)
          break
        case 'gong':
          this.synthesizeGong(ctx, now, masterGain)
          break
        case 'chime':
        default:
          this.synthesizeChime(ctx, now, masterGain)
          break
      }
    } catch (err) {
      console.warn('Audio playback not supported or blocked by browser policy:', err)
    }
  }

  /**
   * Plays an isolated test alarm tone without modifying or interrupting any active completion alarm state.
   */
  startTestAlarm(soundType: AlarmSoundType = 'chime', volumeOverride?: number): void {
    this.stopTestAlarm()
    this.playAlarm(soundType, volumeOverride)
    if (typeof window !== 'undefined') {
      this.testAlarmTimeout = window.setTimeout(() => {
        this.testAlarmTimeout = null
      }, 2200)
    }
  }

  stopTestAlarm(): void {
    if (this.testAlarmTimeout !== null) {
      clearTimeout(this.testAlarmTimeout)
      this.testAlarmTimeout = null
    }
  }

  isTestAlarmPlaying(): boolean {
    return this.testAlarmTimeout !== null
  }

  /**
   * Starts repeating the alarm every 3 seconds until stopped.
   */
  startAlarmLoop(soundType: AlarmSoundType = 'chime'): void {
    if (!this.isSoundEnabled()) return
    this.stopAlarmLoop()
    this.playAlarm(soundType)
    this.alarmLoopInterval = window.setInterval(() => {
      this.playAlarm(soundType)
    }, 3000)
  }

  /**
   * Stops any currently looping session completion alarm.
   */
  stopAlarmLoop(): void {
    if (this.alarmLoopInterval !== null) {
      clearInterval(this.alarmLoopInterval)
      this.alarmLoopInterval = null
    }
  }

  isAlarmPlaying(): boolean {
    return this.alarmLoopInterval !== null
  }

  /**
   * Plays celebratory goal completion chord.
   */
  playGoalCelebration(): void {
    if (!this.isSoundEnabled()) return
    const ctx = this.getAudioContext()
    if (!ctx) return

    try {
      const now = ctx.currentTime
      const notes = [523.25, 659.25, 783.99, 1046.50] // C5, E5, G5, C6
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, now + idx * 0.12)

        gain.gain.setValueAtTime(0, now + idx * 0.12)
        gain.gain.linearRampToValueAtTime(0.18, now + idx * 0.12 + 0.04)
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 1.2)

        osc.connect(gain)
        gain.connect(ctx.destination)

        osc.start(now + idx * 0.12)
        osc.stop(now + idx * 0.12 + 1.2)
      })
    } catch (err) {
      console.warn('Goal celebration audio blocked:', err)
    }
  }

  // --- Synthetic Sound Generators ---

  private synthesizeChime(ctx: AudioContext, startTime: number, destination: AudioNode = ctx.destination): void {
    const freqs = [523.25, 659.25, 783.99] // C5, E5, G5
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, startTime + idx * 0.14)

      gain.gain.setValueAtTime(0, startTime + idx * 0.14)
      gain.gain.linearRampToValueAtTime(0.2, startTime + idx * 0.14 + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + idx * 0.14 + 0.9)

      osc.connect(gain)
      gain.connect(destination)

      osc.start(startTime + idx * 0.14)
      osc.stop(startTime + idx * 0.14 + 0.9)
    })
  }

  private synthesizePulse(ctx: AudioContext, startTime: number, destination: AudioNode = ctx.destination): void {
    const pulses = [880, 1174.66] // A5, D6
    pulses.forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq, startTime + idx * 0.18)

      gain.gain.setValueAtTime(0, startTime + idx * 0.18)
      gain.gain.linearRampToValueAtTime(0.22, startTime + idx * 0.18 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + idx * 0.18 + 0.35)

      osc.connect(gain)
      gain.connect(destination)

      osc.start(startTime + idx * 0.18)
      osc.stop(startTime + idx * 0.18 + 0.35)
    })
  }

  private synthesizeBell(ctx: AudioContext, startTime: number, destination: AudioNode = ctx.destination): void {
    const fundamental = 587.33 // D5
    const partials = [
      { ratio: 1.0, amp: 0.22, decay: 1.4 },
      { ratio: 2.0, amp: 0.12, decay: 0.9 },
      { ratio: 3.0, amp: 0.06, decay: 0.6 },
    ]

    partials.forEach((part) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(fundamental * part.ratio, startTime)

      gain.gain.setValueAtTime(0, startTime)
      gain.gain.linearRampToValueAtTime(part.amp, startTime + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + part.decay)

      osc.connect(gain)
      gain.connect(destination)

      osc.start(startTime)
      osc.stop(startTime + part.decay)
    })
  }

  private synthesizeGong(ctx: AudioContext, startTime: number, destination: AudioNode = ctx.destination): void {
    const fundamental = 146.83 // D3
    const overtones = [
      { freq: fundamental, amp: 0.28, decay: 2.2 },
      { freq: fundamental * 1.5, amp: 0.14, decay: 1.8 },
      { freq: fundamental * 2.2, amp: 0.07, decay: 1.2 },
    ]

    overtones.forEach((tone) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(tone.freq, startTime)

      gain.gain.setValueAtTime(0, startTime)
      gain.gain.linearRampToValueAtTime(tone.amp, startTime + 0.04)
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + tone.decay)

      osc.connect(gain)
      gain.connect(destination)

      osc.start(startTime)
      osc.stop(startTime + tone.decay)
    })
  }
}

export const soundService = new SoundService()

