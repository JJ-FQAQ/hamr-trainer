import { describe, expect, it } from 'vitest'

import { createWorkoutSession } from '../engine/session'
import type { SessionSnapshot } from '../engine/session'
import { createWakeLockManager } from '../audio/wakeLock'
import type { WakeLockLike, WakeLockSentinelLike } from '../audio/wakeLock'
import { createAudioEngine } from '../audio/audioEngine'
import { NO_SUPPORT } from '../audio/support'
import { createVoiceEngine } from '../audio/voice'
import { createHaptics } from '../audio/haptics'
import { DEFAULT_SETTINGS } from '../storage/localStorage'
import type { Settings } from '../storage/localStorage'
import { restSeconds, shuttlesStep } from '../engine/workoutScheduler'
import type { Workout } from '../engine/workoutScheduler'
import { shuttleIntervalMs } from '../engine/hamrTiming'
import { TURN_TECHNIQUE } from '../data/presets'
import { FakeAudioContext, createVisibilityHarness } from './fakeAudio'
import { FakeClock } from './fakeClock'

const L5_INTERVAL = shuttleIntervalMs(5)

const TWO_ROUNDS: Workout = {
  id: 'test_two_rounds',
  name: 'Two Rounds',
  builtIn: false,
  steps: [shuttlesStep(5, 4), restSeconds(30), shuttlesStep(6, 3)],
}

interface Rig {
  clock: FakeClock
  session: ReturnType<typeof createWorkoutSession>
  /** Run the cue-scheduler pump the way the 1 Hz interval would. */
  pump(): void
  advance(ms: number): void
}

/**
 * A session on a platform with NOTHING: no AudioContext, no wake lock, no
 * vibration, no speech. In vitest's `node` environment that is simply the
 * truth, so this needs no stubbing — which is exactly the point.
 */
function bareRig(workout: Workout, settings: Partial<Settings> = {}): Rig {
  const clock = new FakeClock(1_000)
  const pumps: Array<() => void> = []
  const session = createWorkoutSession(
    workout,
    { ...DEFAULT_SETTINGS, ...settings },
    {
      clock,
      setInterval: (callback) => {
        pumps.push(callback)
        return pumps.length
      },
      clearInterval: () => undefined,
      onVisibilityChange: () => () => undefined,
      isVisible: () => true,
    },
  )
  const rig: Rig = {
    clock,
    session,
    pump: () => {
      for (const callback of pumps) callback()
    },
    advance: (ms: number) => {
      clock.advance(ms)
      rig.pump()
    },
  }
  return rig
}

/* ------------------------------------------------------------ degradation */

describe('a platform with no audio session, wake lock, vibration or speech', () => {
  it('reports every capability as false rather than guessing', () => {
    const { session } = bareRig(TWO_ROUNDS)
    expect(session.supports).toEqual({
      audioSession: false,
      wakeLock: false,
      vibrate: false,
      speech: false,
    })
    session.dispose()
  })

  it('still runs the workout end to end', async () => {
    const { clock, session } = bareRig(TWO_ROUNDS)

    await session.start()
    expect(session.getSnapshot().status).toBe('countdown')

    clock.runAll()

    const snapshot = session.getSnapshot()
    expect(snapshot.status).toBe('complete')
    expect(snapshot.globalShuttle).toBe(7)
    expect(snapshot.totalMeters).toBe(140)
    expect(snapshot.highestLevel).toBe(6)
    session.dispose()
  })

  it('never throws from start / pause / resume / stop / advanceManual', async () => {
    const { session } = bareRig(TWO_ROUNDS)
    await expect(session.start()).resolves.toBeUndefined()
    expect(() => session.pause()).not.toThrow()
    expect(() => session.resume()).not.toThrow()
    expect(() => session.advanceManual()).not.toThrow()
    expect(() => session.stop()).not.toThrow()
    await expect(session.testSound()).resolves.toBeUndefined()
    expect(() => session.dispose()).not.toThrow()
  })

  it('survives a subscriber that throws', async () => {
    const { clock, session } = bareRig(TWO_ROUNDS)
    session.subscribe(() => {
      throw new Error('render exploded')
    })
    await session.start()
    expect(() => clock.advance(10_000)).not.toThrow()
    expect(session.getSnapshot().globalShuttle).toBeGreaterThan(0)
    session.dispose()
  })
})

/* --------------------------------------------------------------- snapshot */

describe('the snapshot the live screen reads', () => {
  it('walks idle -> countdown -> running -> resting -> complete', async () => {
    const { clock, session } = bareRig(TWO_ROUNDS)
    expect(session.getSnapshot().status).toBe('idle')

    await session.start()
    expect(session.getSnapshot().status).toBe('countdown')
    expect(session.getSnapshot().countdownLabel).toBe('3')

    clock.advance(1_000)
    expect(session.getSnapshot().countdownLabel).toBe('2')

    clock.advance(2_000) // GO
    expect(session.getSnapshot().status).toBe('running')
    expect(session.getSnapshot().countdownLabel).toBeNull()

    clock.advance(4 * L5_INTERVAL) // four shuttles, then the rest starts
    expect(session.getSnapshot().status).toBe('resting')

    clock.runAll()
    expect(session.getSnapshot().status).toBe('complete')
    session.dispose()
  })

  it('carries level, shuttle counts, distance and the round label', async () => {
    const { clock, session } = bareRig(TWO_ROUNDS)
    await session.start()
    clock.advance(3_000 + 2 * L5_INTERVAL)

    const snapshot: SessionSnapshot = session.getSnapshot()
    expect(snapshot.level).toBe(5)
    expect(snapshot.shuttleInStep).toBe(2)
    expect(snapshot.shuttlesInStepTotal).toBe(4)
    expect(snapshot.shuttleInLevel).toBe(2)
    expect(snapshot.globalShuttle).toBe(2)
    expect(snapshot.totalShuttles).toBe(7)
    expect(snapshot.totalMeters).toBe(40)
    expect(snapshot.stepIndex).toBe(0)
    expect(snapshot.totalSteps).toBe(3)
    expect(snapshot.roundCount).toBe(2)
    expect(snapshot.roundLabel).toBe('Round 1/2')
    expect(snapshot.nextLevel).toBe(6)
    expect(snapshot.highestLevel).toBe(5)
    session.dispose()
  })

  it('runs beepProgress from 0 to 1 across one interval, unrounded', async () => {
    const { clock, session } = bareRig(TWO_ROUNDS)
    await session.start()
    clock.advance(3_000 + L5_INTERVAL) // sitting exactly on a beep

    expect(session.getSnapshot().beepProgress).toBeCloseTo(0, 6)
    expect(session.getSnapshot().intervalMs).toBeCloseTo(L5_INTERVAL, 9)

    clock.advance(L5_INTERVAL / 2)
    expect(session.getSnapshot().beepProgress).toBeCloseTo(0.5, 3)

    clock.advance(L5_INTERVAL / 2 - 1)
    expect(session.getSnapshot().beepProgress).toBeGreaterThan(0.99)
    session.dispose()
  })

  it('counts the rest down in whole seconds', async () => {
    const { clock, session } = bareRig(TWO_ROUNDS)
    await session.start()
    clock.advance(3_000 + 4 * L5_INTERVAL)

    expect(session.getSnapshot().restSecondsRemaining).toBe(30)
    clock.advance(10_000)
    expect(session.getSnapshot().restSecondsRemaining).toBe(20)
    session.dispose()
  })

  it('excludes paused time from elapsed', async () => {
    const { clock, session } = bareRig(TWO_ROUNDS)
    await session.start()
    clock.advance(5_000)

    session.pause()
    expect(session.getSnapshot().status).toBe('paused')
    clock.advance(60_000)
    expect(session.getSnapshot().elapsedMs).toBeCloseTo(5_000, 6)

    session.resume()
    expect(session.getSnapshot().status).toBe('running')
    clock.advance(1_000)
    expect(session.getSnapshot().elapsedMs).toBeCloseTo(6_000, 6)
    session.dispose()
  })
})

/* ----------------------------------------------------------- manual holds */

describe('self-paced steps', () => {
  it('parks on a manual step and leaves it on advanceManual', async () => {
    const { clock, session } = bareRig(TURN_TECHNIQUE)
    await session.start()
    clock.advance(3_000)

    const held = session.getSnapshot()
    expect(held.status).toBe('holding')
    expect(held.manualHold?.label).toBe('20m out, 20m back')
    expect(held.shuttlesInStepTotal).toBe(2)

    clock.advance(45_000) // the user takes their time
    expect(session.getSnapshot().status).toBe('holding')
    expect(session.getSnapshot().elapsedMs).toBeCloseTo(3_000, 6)

    session.advanceManual()
    expect(session.getSnapshot().status).toBe('resting')
    session.dispose()
  })

  /**
   * REGRESSION: Turn Technique is nothing but `manual` steps, which emit no
   * `shuttle` events. The runner only counted events, so the workout completed
   * with globalShuttle 0 — and since the results screen reads shuttles and
   * distance straight off the final snapshot, it reported "0 shuttles, 0 m"
   * for a session the user had just spent ten minutes on.
   */
  it('finishes Turn Technique with real shuttles and real distance', async () => {
    const { clock, session } = bareRig(TURN_TECHNIQUE)
    await session.start()

    let guard = 0
    while (session.getSnapshot().status !== 'complete' && guard < 60) {
      guard += 1
      if (session.getSnapshot().status === 'holding') {
        clock.advance(8_000) // the user runs the pair, then taps Next
        session.advanceManual()
      } else {
        clock.runAll()
      }
    }

    const done = session.getSnapshot()
    expect(done.status).toBe('complete')
    expect(done.totalShuttles).toBe(12)
    expect(done.globalShuttle).toBeGreaterThan(0)
    expect(done.globalShuttle).toBe(12)
    expect(done.totalMeters).toBeGreaterThan(0)
    expect(done.totalMeters).toBe(240) // 12 x 20 m
    session.dispose()
  })
})

/* ------------------------------------------------------------------ audio */

describe('with a live AudioContext', () => {
  function audioRig(workout: Workout) {
    const clock = new FakeClock(1_000)
    const ctx = new FakeAudioContext(clock)
    const audio = createAudioEngine({
      contextFactory: () => ctx,
      support: NO_SUPPORT,
      volume: DEFAULT_SETTINGS.volume,
    })
    const pumps: Array<() => void> = []
    const session = createWorkoutSession(workout, DEFAULT_SETTINGS, {
      clock,
      audio,
      voice: createVoiceEngine({ scope: { synthesis: null, createUtterance: null } }),
      haptics: createHaptics({ scope: { vibrate: null } }),
      support: NO_SUPPORT,
      setInterval: (callback) => {
        pumps.push(callback)
        return pumps.length
      },
      clearInterval: () => undefined,
      onVisibilityChange: () => () => undefined,
      isVisible: () => true,
    })
    return {
      clock,
      ctx,
      audio,
      session,
      pump: () => pumps.forEach((cb) => cb()),
    }
  }

  it('unlocks the context inside start() and queues the countdown ahead of time', async () => {
    const { ctx, session } = audioRig(TWO_ROUNDS)
    expect(ctx.state).toBe('suspended')

    await session.start()

    expect(ctx.state).toBe('running')
    // The whole first 25 s is already in the audio thread's hands, so a stall
    // right now would cost nothing.
    expect(ctx.oscillators.length).toBeGreaterThan(4)
    session.dispose()
  })

  it('cancels queued sound on pause so 25 s of beeps do not fire through it', async () => {
    const { clock, audio, session } = audioRig(TWO_ROUNDS)
    await session.start()
    clock.advance(4_000)
    expect(audio.pendingCount()).toBeGreaterThan(0)

    session.pause()

    expect(audio.pendingCount()).toBe(0)
    session.dispose()
  })

  it('re-anchors when the context comes back from an iOS interruption', async () => {
    const { clock, ctx, session } = audioRig(TWO_ROUNDS)
    await session.start()
    clock.advance(4_000)

    ctx.setState('interrupted')
    const frozen = ctx.currentTime
    const beforeRecovery = ctx.oscillators.length
    clock.advance(20_000)
    expect(ctx.currentTime).toBe(frozen)
    expect(session.getSnapshot().audioState).toBe('interrupted')

    ctx.setState('running')

    expect(session.getSnapshot().audioState).toBe('running')
    // The workout keeps beeping: the recovery actually queued new cues.
    const recovered = ctx.oscillators.slice(beforeRecovery)
    expect(recovered.length).toBeGreaterThan(0)
    // And not one of them lands in the 20 s we slept through.
    const now = ctx.currentTime
    for (const osc of recovered) {
      expect(osc.startedAt).toBeGreaterThanOrEqual(now)
    }
    session.dispose()
  })

  it('plays the three test tones in order', async () => {
    const { ctx, session } = audioRig(TWO_ROUNDS)
    await session.testSound()

    // shuttle (1 note) + levelChange (2 notes) + countdown (1 note)
    expect(ctx.oscillators).toHaveLength(4)
    const starts = ctx.oscillators.map((o) => o.startedAt as number)
    for (let i = 1; i < starts.length; i += 1) {
      expect(starts[i]).toBeGreaterThan(starts[i - 1])
    }
    session.dispose()
  })

  it('applies live settings changes without a restart', async () => {
    const { ctx, audio, session } = audioRig(TWO_ROUNDS)
    await session.start()

    session.updateSettings({ volume: 0.25 })
    expect(audio.getVolume()).toBe(0.25)
    expect(ctx.gains[0].gain.value).toBe(0.25)

    session.updateSettings({ beepEnabled: false })
    expect(ctx.gains[0].gain.value).toBe(0)
    session.dispose()
  })
})

/* -------------------------------------------------------------- wake lock */

class FakeSentinel implements WakeLockSentinelLike {
  released = false
  private readonly listeners = new Set<() => void>()

  async release(): Promise<void> {
    this.released = true
  }

  addEventListener(_type: string, listener: () => void): void {
    this.listeners.add(listener)
  }

  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener)
  }

  /** What the browser does when the page goes into the background. */
  browserReleases(): void {
    this.released = true
    for (const listener of [...this.listeners]) listener()
  }
}

class FakeWakeLock implements WakeLockLike {
  requests = 0
  rejectWith: Error | null = null
  readonly sentinels: FakeSentinel[] = []

  async request(_type: string): Promise<WakeLockSentinelLike> {
    this.requests += 1
    if (this.rejectWith) throw this.rejectWith
    const sentinel = new FakeSentinel()
    this.sentinels.push(sentinel)
    return sentinel
  }
}

describe('wake lock', () => {
  it('reports unsupported honestly instead of pretending it worked', async () => {
    const manager = createWakeLockManager({ scope: { wakeLock: null } })
    expect(manager.getState().supported).toBe(false)
    await expect(manager.request()).resolves.toBe(false)
    expect(manager.getState().active).toBe(false)
    expect(manager.getState().lastError).toContain('not available')
    manager.dispose()
  })

  it('handles a rejected request (Low Power Mode) without throwing', async () => {
    const api = new FakeWakeLock()
    api.rejectWith = new Error('The request is not allowed by the user agent')
    const manager = createWakeLockManager({ scope: { wakeLock: api } })

    await expect(manager.request()).resolves.toBe(false)
    const state = manager.getState()
    expect(state.supported).toBe(true)
    expect(state.active).toBe(false)
    expect(state.requested).toBe(true)
    expect(state.lastError).toContain('not allowed')
    manager.dispose()
  })

  it('reacquires after the browser takes the lock away on hide', async () => {
    const api = new FakeWakeLock()
    const visibility = createVisibilityHarness()
    const manager = createWakeLockManager({
      scope: {
        wakeLock: api,
        onVisibilityChange: visibility.subscribe,
        isVisible: visibility.isVisible,
      },
    })

    await manager.request()
    expect(manager.getState().active).toBe(true)
    expect(api.requests).toBe(1)

    // Screen off / app switcher: the spec releases the lock for us.
    visibility.visible = false
    api.sentinels[0].browserReleases()
    visibility.fire()
    expect(manager.getState().active).toBe(false)
    expect(manager.getState().autoReleaseCount).toBe(1)
    expect(api.requests).toBe(1) // no pointless request while hidden

    // Back in the foreground.
    visibility.visible = true
    visibility.fire()
    await Promise.resolve()
    await Promise.resolve()

    expect(api.requests).toBe(2)
    expect(manager.getState().active).toBe(true)
    manager.dispose()
  })

  it('stops reacquiring once released on purpose', async () => {
    const api = new FakeWakeLock()
    const visibility = createVisibilityHarness()
    const manager = createWakeLockManager({
      scope: {
        wakeLock: api,
        onVisibilityChange: visibility.subscribe,
        isVisible: visibility.isVisible,
      },
    })

    await manager.request()
    await manager.release()
    expect(manager.getState().requested).toBe(false)

    visibility.fire()
    await Promise.resolve()
    expect(api.requests).toBe(1)
    manager.dispose()
  })

  it('is requested by the session when keepScreenAwake is on', async () => {
    const api = new FakeWakeLock()
    const clock = new FakeClock(1_000)
    const session = createWorkoutSession(
      TWO_ROUNDS,
      { ...DEFAULT_SETTINGS, keepScreenAwake: true },
      {
        clock,
        wakeLock: createWakeLockManager({ scope: { wakeLock: api } }),
        setInterval: () => null,
        clearInterval: () => undefined,
        onVisibilityChange: () => () => undefined,
        isVisible: () => true,
      },
    )

    await session.start()
    await Promise.resolve()
    await Promise.resolve()

    expect(api.requests).toBe(1)
    expect(session.getSnapshot().wakeLock.active).toBe(true)
    session.dispose()
  })

  it('is left alone when the user turned the setting off', async () => {
    const api = new FakeWakeLock()
    const clock = new FakeClock(1_000)
    const session = createWorkoutSession(
      TWO_ROUNDS,
      { ...DEFAULT_SETTINGS, keepScreenAwake: false },
      {
        clock,
        wakeLock: createWakeLockManager({ scope: { wakeLock: api } }),
        setInterval: () => null,
        clearInterval: () => undefined,
        onVisibilityChange: () => () => undefined,
        isVisible: () => true,
      },
    )

    await session.start()
    await Promise.resolve()

    expect(api.requests).toBe(0)
    session.dispose()
  })
})
