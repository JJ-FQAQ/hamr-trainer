import { describe, expect, it } from 'vitest'

import { createAudioEngine, CUE_KINDS, isBlockedState } from '../audio/audioEngine'
import type { CueKind } from '../audio/audioEngine'
import { detectSupport, applyPlaybackAudioSession, NO_SUPPORT } from '../audio/support'
import { createVoiceEngine, levelPhrase } from '../audio/voice'
import type { SpeechSynthesisLike, SpeechUtteranceLike } from '../audio/voice'
import { createHaptics } from '../audio/haptics'
import { FakeAudioContext, FakeOscillator } from './fakeAudio'
import { FakeClock } from './fakeClock'

function harness(support = NO_SUPPORT) {
  const clock = new FakeClock(1_000)
  const ctx = new FakeAudioContext(clock)
  const engine = createAudioEngine({
    contextFactory: () => ctx,
    support,
    volume: 0.8,
  })
  return { clock, ctx, engine }
}

describe('feature detection', () => {
  it('reports everything false on a platform with nothing', () => {
    expect(detectSupport({})).toEqual({
      audioSession: false,
      wakeLock: false,
      vibrate: false,
      speech: false,
    })
  })

  it('never throws on a null or primitive scope', () => {
    expect(detectSupport({ navigator: null, window: undefined })).toEqual(NO_SUPPORT)
    expect(detectSupport({ navigator: 42, window: 'nope' })).toEqual(NO_SUPPORT)
  })

  it('detects each capability independently', () => {
    const support = detectSupport({
      navigator: { audioSession: { type: 'auto' }, wakeLock: {}, vibrate: () => true },
      window: { speechSynthesis: {}, SpeechSynthesisUtterance: class {} },
    })
    expect(support).toEqual({
      audioSession: true,
      wakeLock: true,
      vibrate: true,
      speech: true,
    })
  })

  it('does not mistake a non-callable `vibrate` for support', () => {
    expect(detectSupport({ navigator: { vibrate: true } }).vibrate).toBe(false)
  })

  it('needs BOTH speech globals, not just the synthesis object', () => {
    expect(detectSupport({ window: { speechSynthesis: {} } }).speech).toBe(false)
  })
})

describe('iOS audio session', () => {
  it('sets the session type to playback and confirms it stuck', () => {
    const nav = { audioSession: { type: 'auto' } }
    expect(applyPlaybackAudioSession({ navigator: nav })).toBe(true)
    expect(nav.audioSession.type).toBe('playback')
  })

  it('never asks for play-and-record, which can route to the earpiece', () => {
    const nav = { audioSession: { type: 'auto' } }
    applyPlaybackAudioSession({ navigator: nav })
    expect(nav.audioSession.type).not.toBe('play-and-record')
  })

  it('returns false rather than throwing when the API is absent', () => {
    expect(applyPlaybackAudioSession({ navigator: {} })).toBe(false)
    expect(applyPlaybackAudioSession({})).toBe(false)
  })
})

describe('blocked-state detection', () => {
  it('treats the iOS-only "interrupted" as blocked, not just "suspended"', () => {
    expect(isBlockedState('suspended')).toBe(true)
    expect(isBlockedState('interrupted')).toBe(true)
    expect(isBlockedState('running')).toBe(false)
    expect(isBlockedState('closed')).toBe(false)
  })
})

describe('unlock', () => {
  it('resumes a suspended context and plays a priming buffer', async () => {
    const { ctx, engine } = harness()
    expect(ctx.state).toBe('suspended')

    const ok = await engine.unlock()

    expect(ok).toBe(true)
    expect(ctx.resumeCalls).toBe(1)
    expect(ctx.state).toBe('running')
    // The priming buffer is one sample of silence, played immediately.
    expect(ctx.bufferSources).toHaveLength(1)
    expect(ctx.bufferSources[0].startedAt).toBe(0)
    expect(engine.isUnlocked()).toBe(true)
  })

  it('also resumes from "interrupted" — the iOS path a suspended-only check misses', async () => {
    const { ctx, engine } = harness()
    ctx.setState('interrupted')

    await engine.unlock()

    expect(ctx.resumeCalls).toBe(1)
    expect(ctx.state).toBe('running')
  })

  it('applies the playback audio session when the platform has one', async () => {
    const nav = { audioSession: { type: 'auto' } }
    const original = (globalThis as { navigator?: unknown }).navigator
    Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true })
    try {
      const { engine } = harness({ ...NO_SUPPORT, audioSession: true })
      await engine.unlock()
      expect(nav.audioSession.type).toBe('playback')
      expect(engine.audioSessionApplied()).toBe(true)
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        value: original,
        configurable: true,
      })
    }
  })

  it('reports failure instead of throwing when there is no AudioContext at all', async () => {
    const engine = createAudioEngine({ contextFactory: () => null, support: NO_SUPPORT })
    await expect(engine.unlock()).resolves.toBe(false)
    expect(engine.isReady()).toBe(false)
    expect(engine.scheduleCue('shuttle', 0)).toBeNull()
    expect(() => engine.cancelPending()).not.toThrow()
    engine.dispose()
  })

  it('survives a context whose resume() rejects', async () => {
    const { ctx, engine } = harness()
    ctx.resumeFails = true
    await expect(engine.unlock()).resolves.toBe(false)
    expect(engine.isUnlocked()).toBe(false)
  })
})

describe('scheduling', () => {
  it('refuses to schedule until the context is actually running', () => {
    const { engine } = harness()
    expect(engine.scheduleCue('shuttle', 5)).toBeNull()
  })

  it('schedules a cue at the exact absolute context time it was given', async () => {
    const { ctx, engine } = harness()
    await engine.unlock()

    const handle = engine.scheduleCue('shuttle', 12.5)

    expect(handle).not.toBeNull()
    expect(handle?.atContextTime).toBe(12.5)
    expect(ctx.oscillators).toHaveLength(1)
    expect(ctx.oscillators[0].startedAt).toBe(12.5)
  })

  it('clamps a cue scheduled in the past to now rather than dropping it', async () => {
    const { clock, ctx, engine } = harness()
    await engine.unlock()
    clock.advance(5_000)

    const handle = engine.scheduleCue('shuttle', 0.5)

    expect(handle?.atContextTime).toBe(ctx.currentTime)
  })

  it('gives every tone a 5 ms attack and release so nothing clicks', async () => {
    const { ctx, engine } = harness()
    await engine.unlock()

    engine.scheduleCue('shuttle', 10)

    // gains[0] is the master gain created at context setup.
    const cueGain = ctx.gains[1]
    const events = cueGain.gain.events
    expect(events[0]).toMatchObject({ type: 'set', value: 0, time: 10 })
    expect(events[1]).toMatchObject({ type: 'linear', time: 10.005 })
    expect(events[1].value).toBeGreaterThan(0)
    // ...and ramps back to silence at the end of the tone.
    expect(events[events.length - 1]).toMatchObject({ type: 'linear', value: 0 })
  })

  it('respects the mute switch without tearing the context down', async () => {
    const { ctx, engine } = harness()
    await engine.unlock()
    engine.setEnabled(false)

    expect(engine.scheduleCue('shuttle', 1)).toBeNull()
    expect(ctx.gains[0].gain.value).toBe(0)

    engine.setEnabled(true)
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.8)
    expect(engine.scheduleCue('shuttle', 1)).not.toBeNull()
  })

  it('clamps the volume to 0..1 and ignores garbage', async () => {
    const { ctx, engine } = harness()
    await engine.unlock()
    engine.setVolume(5)
    expect(engine.getVolume()).toBe(1)
    engine.setVolume(-2)
    expect(engine.getVolume()).toBe(0)
    engine.setVolume(Number.NaN)
    expect(engine.getVolume()).toBe(0)
    expect(ctx.gains[0].gain.value).toBe(0)
  })
})

describe('cue vocabulary', () => {
  it('gives every cue an acoustically distinct signature', async () => {
    const { ctx, engine } = harness()
    await engine.unlock()

    const signatures = new Map<string, CueKind>()
    for (const kind of CUE_KINDS) {
      const before = ctx.oscillators.length
      engine.scheduleCue(kind, 100)
      const made = ctx.oscillators.slice(before) as FakeOscillator[]
      expect(made.length).toBeGreaterThan(0)

      const sig = made
        .map((osc) => `${osc.type}@${osc.scheduledFrequency}`)
        .join('+')

      // If two cues collide here, the runner cannot tell them apart at 20 m.
      expect(signatures.has(sig)).toBe(false)
      signatures.set(sig, kind)
    }
    expect(signatures.size).toBe(CUE_KINDS.length)
  })

  it('makes levelChange a two-note rise, not a louder shuttle', async () => {
    const { ctx, engine } = harness()
    await engine.unlock()

    engine.scheduleCue('levelChange', 50)
    const notes = ctx.oscillators as FakeOscillator[]

    expect(notes).toHaveLength(2)
    expect(notes[1].scheduledFrequency).toBeGreaterThan(notes[0].scheduledFrequency)
    expect(notes[1].startedAt).toBeGreaterThan(notes[0].startedAt as number)
  })
})

describe('cancellation', () => {
  it('silences and stops every cue still in flight', async () => {
    const { clock, ctx, engine } = harness()
    await engine.unlock()

    engine.scheduleCue('shuttle', 5)
    engine.scheduleCue('shuttle', 10)
    engine.scheduleCue('levelChange', 15)
    expect(engine.pendingCount()).toBe(4) // 2 + 2 notes for levelChange

    clock.advance(100)
    engine.cancelPending()

    expect(engine.pendingCount()).toBe(0)
    const now = ctx.currentTime
    for (const osc of ctx.oscillators as FakeOscillator[]) {
      expect(osc.stoppedAt).not.toBeNull()
      // Stopped at (or before) the cancellation instant, not at its natural end.
      expect(osc.stoppedAt as number).toBeLessThanOrEqual(now + 0.02)
    }
  })

  it('drops finished nodes so the live list cannot grow without bound', async () => {
    const { clock, engine } = harness()
    await engine.unlock()

    for (let i = 0; i < 20; i += 1) engine.scheduleCue('shuttle', i * 0.1)
    clock.advance(10_000)

    expect(engine.pendingCount()).toBe(0)
  })
})

describe('state change listeners', () => {
  it('reports the iOS interrupted -> running round trip', async () => {
    const { ctx, engine } = harness()
    const seen: string[] = []
    engine.onStateChange((state) => seen.push(state))

    await engine.unlock()
    ctx.setState('interrupted')
    ctx.setState('running')

    expect(seen).toContain('interrupted')
    expect(seen[seen.length - 1]).toBe('running')
  })
})

/* --------------------------------------------------------- decorative layers */

describe('voice (decoration only)', () => {
  function fakeSynth() {
    const spoken: SpeechUtteranceLike[] = []
    const synthesis: SpeechSynthesisLike = {
      speaking: false,
      pending: false,
      speak: (utterance) => {
        spoken.push(utterance)
      },
      cancel: () => undefined,
    }
    const createUtterance = (text: string): SpeechUtteranceLike => ({
      text,
      rate: 1,
      pitch: 1,
      volume: 1,
      lang: '',
      onend: null,
      onerror: null,
    })
    return { spoken, scope: { synthesis, createUtterance } }
  }

  it('is a clean no-op on a platform with no speech synthesis', () => {
    const voice = createVoiceEngine({ scope: { synthesis: null, createUtterance: null } })
    expect(voice.supported).toBe(false)
    expect(voice.speak('Level 6')).toBe(false)
    expect(voice.prime()).toBe(false)
    expect(() => voice.cancel()).not.toThrow()
    expect(() => voice.dispose()).not.toThrow()
  })

  it('swallows a synthesis that throws instead of taking the workout down', () => {
    const voice = createVoiceEngine({
      scope: {
        synthesis: {
          speaking: false,
          pending: false,
          speak: () => {
            throw new Error('speech engine died')
          },
          cancel: () => undefined,
        },
        createUtterance: (text) => ({
          text,
          rate: 1,
          pitch: 1,
          volume: 1,
          lang: '',
          onend: null,
          onerror: null,
        }),
      },
    })
    expect(voice.speak('Rest')).toBe(false)
    expect(voice.spokenCount()).toBe(0)
  })

  it('speaks short phrases and honours the enable toggle', () => {
    const { spoken, scope } = fakeSynth()
    const voice = createVoiceEngine({ scope })

    expect(voice.speak(levelPhrase(6))).toBe(true)
    expect(spoken[spoken.length - 1].text).toBe('Level 6')

    voice.setEnabled(false)
    expect(voice.speak('Rest')).toBe(false)
    expect(spoken).toHaveLength(1)
  })
})

describe('haptics (absent on iOS)', () => {
  it('reports unsupported and no-ops when navigator.vibrate is missing', () => {
    const haptics = createHaptics({ scope: { vibrate: null } })
    expect(haptics.supported).toBe(false)
    expect(haptics.isEnabled()).toBe(false)
    expect(haptics.pulse('shuttle')).toBe(false)
    expect(() => haptics.stop()).not.toThrow()
  })

  it('fires named patterns where the API exists', () => {
    const calls: Array<number | number[]> = []
    const haptics = createHaptics({
      scope: {
        vibrate: (pattern) => {
          calls.push(pattern)
          return true
        },
      },
    })
    haptics.pulse('shuttle')
    haptics.pulse('levelChange')
    expect(calls[0]).toBe(35)
    expect(calls[1]).toEqual([50, 70, 50])
    expect(haptics.pulseCount()).toBe(2)
  })

  it('never throws when the platform vibrate throws', () => {
    const haptics = createHaptics({
      scope: {
        vibrate: () => {
          throw new Error('no motor')
        },
      },
    })
    expect(haptics.pulse('go')).toBe(false)
  })
})
