import { describe, expect, it } from 'vitest'

import { createAudioEngine } from '../audio/audioEngine'
import {
  createCueScheduler,
  defaultCueFor,
  DEFAULT_LOOKAHEAD_MS,
  DEFAULT_PAST_TOLERANCE_MS,
  DEFAULT_TICK_MS,
} from '../audio/cueScheduler'
import type { ScheduledCueRecord } from '../audio/cueScheduler'
import { NO_SUPPORT } from '../audio/support'
import { compileWorkout, restSeconds, shuttlesStep } from '../engine/workoutScheduler'
import type { Workout } from '../engine/workoutScheduler'
import { L5_L6_BRIDGE } from '../data/presets'
import { FakeAudioContext } from './fakeAudio'
import { FakeClock } from './fakeClock'

/**
 * A stand-in for `WorkoutRunner.elapsedMs()` with the same pause semantics, so
 * the pump's arithmetic can be tested without dragging the whole runtime in.
 */
function elapsedSource(clock: FakeClock) {
  let t0 = clock.now()
  let pauseOffsetMs = 0
  let pausedAtMs = 0
  let paused = false
  return {
    elapsedMs(): number {
      const reference = paused ? pausedAtMs : clock.now()
      return Math.max(0, reference - t0 - pauseOffsetMs)
    },
    restart(): void {
      t0 = clock.now()
      pauseOffsetMs = 0
      paused = false
    },
    pause(): void {
      pausedAtMs = clock.now()
      paused = true
    },
    resume(): void {
      pauseOffsetMs += clock.now() - pausedAtMs
      paused = false
    },
  }
}

interface Harness {
  clock: FakeClock
  ctx: FakeAudioContext
  records: ScheduledCueRecord[]
  scheduler: ReturnType<typeof createCueScheduler>
  elapsed: ReturnType<typeof elapsedSource>
  unlock(): Promise<void>
}

async function setup(
  workout: Workout,
  options: { lookaheadMs?: number; autoUnlock?: boolean } = {},
): Promise<Harness> {
  const clock = new FakeClock(1_000)
  const ctx = new FakeAudioContext(clock)
  const audio = createAudioEngine({ contextFactory: () => ctx, support: NO_SUPPORT })
  const compiled = compileWorkout(workout)
  const elapsed = elapsedSource(clock)
  const records: ScheduledCueRecord[] = []

  const scheduler = createCueScheduler({
    events: compiled.events,
    audio,
    now: () => clock.now(),
    elapsedMs: () => elapsed.elapsedMs(),
    lookaheadMs: options.lookaheadMs ?? 25_000,
    // The pump is driven by hand in these tests; a real interval would make
    // them depend on vitest's timer mocking instead of the arithmetic.
    setInterval: () => null,
    clearInterval: () => undefined,
    onScheduled: (record) => records.push(record),
  })

  const harness: Harness = {
    clock,
    ctx,
    records,
    scheduler,
    elapsed,
    async unlock() {
      await audio.unlock()
      elapsed.restart()
    },
  }
  if (options.autoUnlock !== false) await harness.unlock()
  return harness
}

const SHORT_WORKOUT: Workout = {
  id: 'test_short',
  name: 'Short',
  builtIn: false,
  steps: [shuttlesStep(5, 6), restSeconds(60), shuttlesStep(6, 4)],
}

/* ------------------------------------------------------------ time mapping */

describe('perf -> AudioContext mapping', () => {
  it('maps a workout offset to the right audio time at the start', async () => {
    const { scheduler } = await setup(SHORT_WORKOUT)
    scheduler.start()

    const anchor = scheduler.getAnchor()
    expect(anchor).not.toBeNull()
    // Clock is at 1000 ms with 0 elapsed, so workout t0 sits at perf 1000.
    expect(anchor?.perfT0).toBe(1_000)
    expect(anchor?.ctxT0).toBe(0)
    // Offsets convert straight to seconds off ctxT0.
    expect(scheduler.audioTimeForOffset(6_857.142857)).toBeCloseTo(6.857142857, 9)
    expect(scheduler.perfToAudioTime(1_000 + 6_857.142857)).toBeCloseTo(6.857142857, 9)
  })

  it('stays correct across a pause and resume', async () => {
    const { clock, scheduler, elapsed } = await setup(SHORT_WORKOUT)
    scheduler.start()

    clock.advance(5_000)
    expect(elapsed.elapsedMs()).toBe(5_000)

    elapsed.pause()
    scheduler.pause()
    clock.advance(10_000) // ten seconds of real time with the workout frozen
    elapsed.resume()
    scheduler.resume()

    const anchor = scheduler.getAnchor()
    // Wall clock is at 16 000 with only 5 000 ms of workout elapsed, so the
    // workout's t0 has effectively slid ten seconds later in both domains.
    expect(anchor?.perfT0).toBe(11_000)
    expect(anchor?.ctxT0).toBeCloseTo(10, 9)

    // The offset the workout is standing on right now must map to "now".
    expect(scheduler.audioTimeForOffset(5_000)).toBeCloseTo(15, 9)
    // ...and one shuttle later must be exactly one interval into the future.
    expect(scheduler.audioTimeForOffset(5_000 + 6_857.142857)).toBeCloseTo(
      15 + 6.857142857,
      9,
    )
    expect(scheduler.perfToAudioTime(clock.now())).toBeCloseTo(15, 9)
  })

  it('keeps the mapping exact after a manual hold of arbitrary length', async () => {
    const { clock, scheduler, elapsed } = await setup(SHORT_WORKOUT)
    scheduler.start()

    clock.advance(2_000)
    elapsed.pause() // parked on a self-paced step
    scheduler.pause()
    clock.advance(137_431) // the user took a while
    elapsed.resume()
    scheduler.resume()

    expect(scheduler.audioTimeForOffset(2_000)).toBeCloseTo(clock.now() / 1000 - 1, 6)
  })
})

/* ---------------------------------------------------------- exactly once */

describe('the lookahead pump', () => {
  it('defaults to a 25 s horizon on a 1 s tick, not the metronome tutorial 100 ms', () => {
    // The tutorial figure buys live tempo changes. Our cadence is fixed at
    // compile time, so the only thing a short horizon buys us is missed beeps
    // during an iOS suspension. If this number ever shrinks, that is a bug.
    expect(DEFAULT_LOOKAHEAD_MS).toBe(25_000)
    expect(DEFAULT_TICK_MS).toBe(1_000)
    expect(DEFAULT_PAST_TOLERANCE_MS).toBeLessThan(1_000)
  })

  it('schedules every cue exactly once and never twice', async () => {
    const { clock, records, scheduler } = await setup(L5_L6_BRIDGE)
    const compiled = compileWorkout(L5_L6_BRIDGE)
    scheduler.start()

    // Run the whole workout at the real 1 Hz pump rate.
    const totalMs = compiled.totalDurationMs + 5_000
    for (let t = 0; t < totalMs; t += 1_000) {
      clock.advance(1_000)
      scheduler.pump()
    }

    const indices = records.map((r) => r.eventIndex)
    expect(indices).toHaveLength(compiled.events.length)
    expect(new Set(indices).size).toBe(indices.length)
    // Every event, in timeline order, exactly once.
    expect(indices).toEqual(compiled.events.map((_, i) => i))
    expect(scheduler.droppedCount()).toBe(0)
  })

  it('places each cue at the audio time its offset demands', async () => {
    const { clock, records, scheduler } = await setup(SHORT_WORKOUT)
    scheduler.start()

    for (let t = 0; t < 20_000; t += 1_000) {
      clock.advance(1_000)
      scheduler.pump()
    }

    for (const record of records) {
      // ctxT0 is 0 here, so the audio time is the offset in seconds.
      expect(record.atContextTime).toBeCloseTo(record.atMs / 1000, 6)
    }
  })

  it('only reaches one horizon ahead, not the whole workout at once', async () => {
    const { records, scheduler } = await setup(L5_L6_BRIDGE, { lookaheadMs: 25_000 })
    scheduler.start()

    const furthest = Math.max(...records.map((r) => r.atMs))
    expect(furthest).toBeLessThanOrEqual(25_000)
    expect(records.length).toBeGreaterThan(0)
  })

  it('costs zero beeps across a 20-second JS stall', async () => {
    const { clock, records, scheduler } = await setup(L5_L6_BRIDGE)
    scheduler.start()
    const scheduledBeforeStall = new Set(records.map((r) => r.eventIndex))

    // JS is frozen: the clock runs, the pump does not.
    clock.advance(20_000)

    const compiled = compileWorkout(L5_L6_BRIDGE)
    const dueDuringStall = compiled.events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => event.atMs <= 20_000)

    // Everything that had to sound during the stall was handed to the audio
    // thread before it began. This is the whole reason the horizon is 25 s.
    for (const { index } of dueDuringStall) {
      expect(scheduledBeforeStall.has(index)).toBe(true)
    }

    // And the recovery pump does not re-issue any of them.
    scheduler.pump()
    const indices = records.map((r) => r.eventIndex)
    expect(new Set(indices).size).toBe(indices.length)
  })
})

/* ------------------------------------------------------ iOS interruption */

describe('recovery from an iOS interruption', () => {
  it('re-anchors from wall time and drops the cues whose moment passed', async () => {
    const { clock, ctx, records, scheduler } = await setup(L5_L6_BRIDGE)
    scheduler.start()

    clock.advance(3_000)
    scheduler.pump()
    const beforeInterruption = records.length
    expect(beforeInterruption).toBeGreaterThan(0)

    // The screen locks. The AudioContext is interrupted, so its currentTime
    // STOPS while wall time keeps running.
    ctx.setState('interrupted')
    const frozenCtxTime = ctx.currentTime
    clock.advance(30_000)
    expect(ctx.currentTime).toBe(frozenCtxTime)

    // Back to the foreground.
    ctx.setState('running')
    scheduler.reanchor()
    scheduler.pump()

    const recovered = records.slice(beforeInterruption)
    expect(recovered.length).toBeGreaterThan(0)

    // Nothing from the blackout is replayed: every cue issued after recovery
    // belongs to the future, not to the 30 s we slept through.
    const elapsedAtRecovery = 33_000
    for (const record of recovered) {
      expect(record.atMs).toBeGreaterThan(elapsedAtRecovery)
    }

    // Still exactly once overall — the cursor moved forward, never back.
    const indices = records.map((r) => r.eventIndex)
    expect(new Set(indices).size).toBe(indices.length)
    for (let i = 1; i < indices.length; i += 1) {
      expect(indices[i]).toBeGreaterThan(indices[i - 1])
    }
  })

  it('re-ties both clocks so post-recovery cues land at the right audio time', async () => {
    const { clock, ctx, records, scheduler } = await setup(L5_L6_BRIDGE)
    scheduler.start()

    ctx.setState('interrupted')
    clock.advance(30_000)
    ctx.setState('running')
    scheduler.reanchor()
    scheduler.pump()

    const ctxNow = ctx.currentTime
    for (const record of records.filter((r) => r.atMs > 30_000)) {
      // Offset 30 000 is "now", so a cue at offset X sounds (X - 30 000) ms later.
      expect(record.atContextTime).toBeCloseTo(ctxNow + (record.atMs - 30_000) / 1000, 6)
    }
  })

  it('cancels the queued future on pause — 25 s of beeps would otherwise fire through it', async () => {
    const clock = new FakeClock(1_000)
    const ctx = new FakeAudioContext(clock)
    const audio = createAudioEngine({ contextFactory: () => ctx, support: NO_SUPPORT })
    await audio.unlock()
    const compiled = compileWorkout(L5_L6_BRIDGE)
    const elapsed = elapsedSource(clock)

    const scheduler = createCueScheduler({
      events: compiled.events,
      audio,
      now: () => clock.now(),
      elapsedMs: () => elapsed.elapsedMs(),
      setInterval: () => null,
      clearInterval: () => undefined,
    })

    scheduler.start()
    expect(audio.pendingCount()).toBeGreaterThan(0)

    clock.advance(2_000)
    elapsed.pause()
    scheduler.pause()

    expect(audio.pendingCount()).toBe(0)
  })

  it('is inert until audio is unlocked, then anchors on the next pump', async () => {
    // The AudioContext is only created inside the unlock gesture, so a
    // scheduler that starts first must bind to nothing rather than to a
    // frozen `currentTime` of zero.
    const { records, scheduler, unlock } = await setup(SHORT_WORKOUT, {
      autoUnlock: false,
    })

    scheduler.start()
    expect(scheduler.getAnchor()).toBeNull()
    expect(records).toHaveLength(0)

    await unlock()
    scheduler.pump()

    expect(scheduler.getAnchor()).not.toBeNull()
    expect(records.length).toBeGreaterThan(0)
  })
})

/* ------------------------------------------------------------- cue mapping */

describe('event -> cue mapping', () => {
  it('gives the countdown ticks a tick and GO its own tone', () => {
    const compiled = compileWorkout(SHORT_WORKOUT, { countdownSeconds: 3 })
    const countdowns = compiled.events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => event.kind === 'countdown')

    const kinds = countdowns.map(({ event, index }) =>
      defaultCueFor(event, index, compiled.events),
    )
    expect(kinds).toEqual(['countdown', 'countdown', 'countdown', 'go'])
  })

  it('treats the end of a rest as another GO', () => {
    const compiled = compileWorkout(SHORT_WORKOUT)
    const index = compiled.events.findIndex((e) => e.kind === 'restEnd')
    expect(defaultCueFor(compiled.events[index], index, compiled.events)).toBe('go')
  })

  it('marks a rest that closes a work block as a completed round', () => {
    const compiled = compileWorkout(SHORT_WORKOUT)
    const index = compiled.events.findIndex((e) => e.kind === 'restStart')
    expect(defaultCueFor(compiled.events[index], index, compiled.events)).toBe(
      'roundComplete',
    )
  })

  it('uses the plain rest tone for a rest with no work before it', () => {
    const leadingRest: Workout = {
      id: 'test_lead_rest',
      name: 'Leading rest',
      builtIn: false,
      steps: [restSeconds(30), shuttlesStep(5, 4)],
    }
    const compiled = compileWorkout(leadingRest)
    const index = compiled.events.findIndex((e) => e.kind === 'restStart')
    expect(defaultCueFor(compiled.events[index], index, compiled.events)).toBe('restStart')
  })

  it('maps shuttles, level changes, warnings and completion', () => {
    const compiled = compileWorkout(SHORT_WORKOUT)
    const kindOf = (kind: string): string | null => {
      const index = compiled.events.findIndex((e) => e.kind === kind)
      return defaultCueFor(compiled.events[index], index, compiled.events)
    }
    expect(kindOf('shuttle')).toBe('shuttle')
    expect(kindOf('levelChange')).toBe('levelChange')
    expect(kindOf('restWarning')).toBe('restWarning')
    expect(kindOf('complete')).toBe('workoutComplete')
  })
})
