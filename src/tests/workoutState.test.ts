import { describe, expect, it } from 'vitest'
import { TURN_TECHNIQUE } from '../data/presets'
import { shuttleIntervalMs } from '../engine/hamrTiming'
import type { Workout } from '../engine/workoutScheduler'
import { compileWorkout, manualStep, restStep, shuttlesStep } from '../engine/workoutScheduler'
import type { RunnerNotification } from '../engine/workoutState'
import { WorkoutRunner } from '../engine/workoutState'
import { FakeClock } from './fakeClock'

const NO_COUNTDOWN = { countdownSeconds: 0 }
const I5 = shuttleIntervalMs(5)
const I6 = shuttleIntervalMs(6)

function makeWorkout(steps: Workout['steps'], name = 'rt'): Workout {
  return { id: `test.${name}`, name, steps, builtIn: false }
}

interface FiredEvent {
  kind: string
  globalShuttle?: number
  scheduledAtMs: number
  firedAtMs: number
  latenessMs: number
}

/** Wire a runner to a fake clock and capture every event it emits. */
function harness(workout: Workout, startAt = 1234, options = NO_COUNTDOWN) {
  const compiled = compileWorkout(workout, options)
  const clock = new FakeClock(startAt)
  const runner = new WorkoutRunner({ compiled, clock })
  const fired: FiredEvent[] = []
  const statuses: string[] = []
  runner.addListener((n: RunnerNotification) => {
    if (n.type === 'event') {
      fired.push({
        kind: n.event.kind,
        globalShuttle: n.event.globalShuttle,
        scheduledAtMs: n.scheduledAtMs,
        firedAtMs: n.firedAtMs,
        latenessMs: n.latenessMs,
      })
    } else if (n.type === 'status') {
      statuses.push(n.status)
    }
  })
  return { compiled, clock, runner, fired, statuses, t0: startAt }
}

describe('WorkoutRunner — punctual clock', () => {
  it('fires every compiled event once, in order, at its absolute offset', () => {
    const { compiled, clock, runner, fired, t0 } = harness(
      makeWorkout([shuttlesStep(5, 4), restStep(60_000), shuttlesStep(6, 3)]),
    )
    runner.start()
    clock.runAll()

    expect(fired).toHaveLength(compiled.events.length)
    expect(fired.map((f) => f.kind)).toEqual(compiled.events.map((e) => e.kind))
    fired.forEach((f, i) => {
      expect(f.firedAtMs).toBeCloseTo(t0 + compiled.events[i].atMs, 9)
      expect(f.latenessMs).toBe(0)
    })
    expect(runner.getStatus()).toBe('complete')
  })

  it('does not anchor t0 to zero', () => {
    const { clock, runner, fired } = harness(makeWorkout([shuttlesStep(5, 2)]), 987_654)
    runner.start()
    clock.runAll()
    expect(fired[0].firedAtMs).toBeCloseTo(987_654 + I5, 9)
  })

  it('runs the countdown before the first shuttle', () => {
    const { clock, runner, fired, t0 } = harness(makeWorkout([shuttlesStep(5, 2)]), 0, {
      countdownSeconds: 3,
    })
    runner.start()
    clock.runAll()
    expect(fired.slice(0, 4).map((f) => f.kind)).toEqual([
      'countdown',
      'countdown',
      'countdown',
      'countdown',
    ])
    expect(fired.slice(0, 4).map((f) => f.firedAtMs)).toEqual([0, 1000, 2000, 3000])
    expect(fired[4].kind).toBe('shuttle')
    expect(fired[4].firedAtMs).toBeCloseTo(t0 + 3000 + I5, 9)
  })

  it('reports elapsed time, level and countdown-to-next-beep in the snapshot', () => {
    const { clock, runner } = harness(makeWorkout([shuttlesStep(5, 4), shuttlesStep(6, 2)]))
    runner.start()
    clock.runUntil(1234 + 3 * I5 + 1000)

    const snap = runner.getSnapshot()
    expect(snap.status).toBe('running')
    expect(snap.globalShuttle).toBe(3)
    expect(snap.shuttleInStep).toBe(3)
    expect(snap.level).toBe(5)
    expect(snap.currentIntervalMs).toBeCloseTo(I5, 9)
    expect(snap.elapsedMs).toBeCloseTo(3 * I5 + 1000, 6)
    expect(snap.msUntilNextBeep).toBeCloseTo(I5 - 1000, 6)
    expect(snap.totalShuttles).toBe(6)
    expect(snap.isResting).toBe(false)

    clock.runAll()
    const done = runner.getSnapshot()
    expect(done.status).toBe('complete')
    expect(done.globalShuttle).toBe(6)
    expect(done.level).toBe(6)
    expect(done.progress).toBe(1)
    expect(done.msUntilNextBeep).toBeNull()
  })

  it('tracks rest state and remaining rest time', () => {
    const { clock, runner } = harness(
      makeWorkout([shuttlesStep(5, 1), restStep(60_000), shuttlesStep(5, 1)]),
    )
    runner.start()
    clock.runUntil(1234 + I5 + 20_000)
    const snap = runner.getSnapshot()
    expect(snap.isResting).toBe(true)
    expect(snap.restRemainingMs).toBeCloseTo(40_000, 6)
    expect(snap.roundIndex).toBe(0)

    clock.runUntil(1234 + I5 + 61_000)
    expect(runner.getSnapshot().isResting).toBe(false)
    expect(runner.getSnapshot().roundIndex).toBe(1)
  })
})

describe('WorkoutRunner — pause and resume', () => {
  it('shifts every remaining event by exactly the pause duration', () => {
    const workout = makeWorkout([shuttlesStep(5, 6), shuttlesStep(6, 2)])
    const { compiled, clock, runner, fired, t0 } = harness(workout, 1000)
    const PAUSE_MS = 5000

    runner.start()
    // Let three shuttles go by, then pause between beeps.
    clock.runUntil(t0 + 3 * I5 + 1)
    expect(fired.filter((f) => f.kind === 'shuttle')).toHaveLength(3)

    expect(runner.pause()).toBe(true)
    expect(runner.getStatus()).toBe('paused')
    const elapsedAtPause = runner.getSnapshot().elapsedMs

    clock.advance(PAUSE_MS)
    // Nothing may fire while paused.
    expect(fired).toHaveLength(3)
    expect(runner.getSnapshot().elapsedMs).toBe(elapsedAtPause)

    expect(runner.resume()).toBe(true)
    clock.runAll()

    // Nothing dropped, nothing doubled.
    expect(fired).toHaveLength(compiled.events.length)
    expect(fired.map((f) => f.kind)).toEqual(compiled.events.map((e) => e.kind))
    const shuttleNumbers = fired
      .filter((f) => f.kind === 'shuttle')
      .map((f) => f.globalShuttle)
    expect(shuttleNumbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8])

    fired.forEach((f, i) => {
      const original = t0 + compiled.events[i].atMs
      const expected = i < 3 ? original : original + PAUSE_MS
      expect(f.firedAtMs).toBeCloseTo(expected, 9)
      expect(f.scheduledAtMs).toBeCloseTo(expected, 9)
    })

    // Elapsed excludes the pause entirely.
    expect(runner.elapsedMs()).toBeCloseTo(compiled.totalDurationMs, 6)
  })

  it('survives repeated pauses, shifting the tail by each pause in turn', () => {
    const { compiled, clock, runner, fired, t0 } = harness(makeWorkout([shuttlesStep(5, 6)]), 500)
    runner.start()
    clock.runUntil(t0 + I5 + 10) // shuttle 1 done
    runner.pause()
    clock.advance(1500)
    runner.resume()
    clock.runUntil(t0 + 3 * I5 + 1500 + 10) // shuttles 2-3 done
    runner.pause()
    clock.advance(2500)
    runner.resume()
    clock.runAll()

    expect(fired).toHaveLength(compiled.events.length)
    const shuttles = fired.filter((f) => f.kind === 'shuttle')
    const expected = [
      I5,
      2 * I5 + 1500,
      3 * I5 + 1500,
      4 * I5 + 4000,
      5 * I5 + 4000,
      6 * I5 + 4000,
    ]
    shuttles.forEach((f, i) => {
      expect(f.firedAtMs).toBeCloseTo(t0 + expected[i], 9)
      expect(f.scheduledAtMs).toBeCloseTo(t0 + expected[i], 9)
    })
    // Total paused time (4000 ms) is excluded from elapsed.
    expect(runner.elapsedMs()).toBeCloseTo(compiled.totalDurationMs, 6)
  })

  it('ignores pause/resume in the wrong state', () => {
    const { clock, runner } = harness(makeWorkout([shuttlesStep(5, 2)]))
    expect(runner.resume()).toBe(false)
    runner.start()
    expect(runner.resume()).toBe(false)
    expect(runner.pause()).toBe(true)
    expect(runner.pause()).toBe(false)
    runner.resume()
    clock.runAll()
    expect(runner.pause()).toBe(false)
  })

  it('stops for good', () => {
    const { clock, runner, fired, t0 } = harness(makeWorkout([shuttlesStep(5, 6)]))
    runner.start()
    clock.runUntil(t0 + 2 * I5 + 5)
    const count = fired.length
    runner.stop()
    clock.runAll()
    expect(fired).toHaveLength(count)
    expect(runner.getStatus()).toBe('stopped')
  })
})

describe('WorkoutRunner — drift under a late clock', () => {
  const SHUTTLES = 12

  function driftHarness() {
    const h = harness(makeWorkout([shuttlesStep(5, SHUTTLES)]), 2000)
    // Every wake lands 80-300 ms late, and wake #5 lands two FULL intervals late
    // (screen off, tab throttled, the phone decided to sleep).
    h.clock.lateness = (wakeIndex) =>
      wakeIndex === 5 ? 2 * I5 + 137 : 80 + ((wakeIndex * 57) % 221)
    return h
  }

  it('drops nothing — every beep fires exactly once, in order', () => {
    const { clock, runner, fired, compiled } = driftHarness()
    runner.start()
    clock.runAll()

    expect(fired).toHaveLength(compiled.events.length)
    const shuttles = fired.filter((f) => f.kind === 'shuttle')
    expect(shuttles).toHaveLength(SHUTTLES)
    expect(shuttles.map((f) => f.globalShuttle)).toEqual(
      Array.from({ length: SHUTTLES }, (_, i) => i + 1),
    )
    expect(runner.getStatus()).toBe('complete')
  })

  it('never moves a target — the Nth beep stays at t0 + N * interval', () => {
    const { clock, runner, fired, t0 } = driftHarness()
    runner.start()
    clock.runAll()

    const shuttles = fired.filter((f) => f.kind === 'shuttle')
    shuttles.forEach((f, i) => {
      expect(f.scheduledAtMs).toBeCloseTo(t0 + (i + 1) * I5, 9)
    })
    // Spacing between targets is the interval to the last decimal, start to end.
    for (let i = 1; i < shuttles.length; i += 1) {
      expect(shuttles[i].scheduledAtMs - shuttles[i - 1].scheduledAtMs).toBeCloseTo(I5, 6)
    }
    expect(
      shuttles[shuttles.length - 1].scheduledAtMs - shuttles[0].scheduledAtMs,
    ).toBeCloseTo((SHUTTLES - 1) * I5, 6)
  })

  it('does not accumulate error — lateness stays bounded by one wake', () => {
    const { clock, runner, fired } = driftHarness()
    runner.start()
    clock.runAll()

    const shuttles = fired.filter((f) => f.kind === 'shuttle')
    const MAX_SINGLE_WAKE_LATENESS = 300

    // Chaining setTimeout(interval) would make this grow to ~12 * 190 ms.
    const lateAfterCatchUp = shuttles.slice(7).map((f) => f.latenessMs)
    expect(Math.max(...lateAfterCatchUp)).toBeLessThanOrEqual(MAX_SINGLE_WAKE_LATENESS + 1)
    expect(shuttles[shuttles.length - 1].latenessMs).toBeLessThanOrEqual(
      MAX_SINGLE_WAKE_LATENESS + 1,
    )

    // Even the worst beep is only ever one bad wake late, never N bad wakes.
    expect(Math.max(...shuttles.map((f) => f.latenessMs))).toBeLessThanOrEqual(2 * I5 + 140)
    // Every beep still lands after its target, never before it.
    expect(shuttles.every((f) => f.latenessMs >= 0)).toBe(true)
  })

  it('fires missed beeps in order after a catastrophically late wake', () => {
    const { clock, runner, fired } = driftHarness()
    runner.start()
    clock.runAll()

    const shuttles = fired.filter((f) => f.kind === 'shuttle')
    // Several beeps share one wake instant: they were caught up, not dropped.
    const distinctInstants = new Set(shuttles.map((f) => f.firedAtMs))
    expect(distinctInstants.size).toBeLessThan(shuttles.length)

    // Fire times are non-decreasing and the order matches the schedule.
    for (let i = 1; i < shuttles.length; i += 1) {
      expect(shuttles[i].firedAtMs).toBeGreaterThanOrEqual(shuttles[i - 1].firedAtMs)
      expect(shuttles[i].scheduledAtMs).toBeGreaterThan(shuttles[i - 1].scheduledAtMs)
    }
  })

  it('recovers the schedule after the late wake instead of shifting it', () => {
    const { clock, runner, fired, t0 } = driftHarness()
    runner.start()
    clock.runAll()

    const shuttles = fired.filter((f) => f.kind === 'shuttle')
    const last = shuttles[shuttles.length - 1]
    // A chained implementation would land ~2.3 s past target here.
    expect(last.firedAtMs - (t0 + SHUTTLES * I5)).toBeLessThan(400)
  })

  it('is exact when the clock is punctual (control case)', () => {
    const { clock, runner, fired, t0 } = harness(makeWorkout([shuttlesStep(5, SHUTTLES)]), 2000)
    runner.start()
    clock.runAll()
    const shuttles = fired.filter((f) => f.kind === 'shuttle')
    shuttles.forEach((f, i) => {
      expect(f.firedAtMs).toBeCloseTo(t0 + (i + 1) * I5, 9)
      expect(f.latenessMs).toBe(0)
    })
  })
})

describe('WorkoutRunner — self-paced steps', () => {
  it('holds on a manual step until the user advances', () => {
    const compiled = compileWorkout(TURN_TECHNIQUE, NO_COUNTDOWN)
    const clock = new FakeClock(0)
    const runner = new WorkoutRunner({ compiled, clock })
    const holds: string[] = []
    runner.addListener((n) => {
      if (n.type === 'hold') holds.push(n.hold.label)
    })

    runner.start()
    expect(runner.getStatus()).toBe('holding')
    expect(runner.getSnapshot().activeHold?.count).toBe(2)

    let guard = 0
    while (runner.getStatus() !== 'complete' && guard < 50) {
      guard += 1
      if (runner.getStatus() === 'holding') {
        clock.advance(8000) // the user takes 8 s to run the pair
        runner.advanceManual()
      } else {
        clock.runAll()
      }
    }

    expect(holds).toHaveLength(6)
    expect(runner.getStatus()).toBe('complete')
    // 5 rests of 30 s is the only clock-driven time in this workout.
    expect(runner.elapsedMs()).toBeCloseTo(5 * 30_000, 6)
  })

  it('ignores advanceManual when nothing is being held', () => {
    const { runner } = harness(makeWorkout([shuttlesStep(5, 2)]))
    expect(runner.advanceManual()).toBe(false)
    runner.start()
    expect(runner.advanceManual()).toBe(false)
  })

  /**
   * REGRESSION: a `manual` step counts toward `compiled.totalShuttles` but
   * emits no `shuttle` events, and the runner only ever credited shuttles from
   * events. Turn Technique is all manual steps, so it ran to completion with
   * globalShuttle stuck at 0 and the results screen said "0 shuttles, 0 m".
   */
  it('credits a completed manual hold toward globalShuttle', () => {
    const compiled = compileWorkout(TURN_TECHNIQUE, NO_COUNTDOWN)
    const clock = new FakeClock(0)
    const runner = new WorkoutRunner({ compiled, clock })

    runner.start()
    expect(compiled.totalShuttles).toBe(12)
    expect(runner.getSnapshot().globalShuttle).toBe(0)

    let guard = 0
    let creditedAfterFirstHold = -1
    while (runner.getStatus() !== 'complete' && guard < 50) {
      guard += 1
      if (runner.getStatus() === 'holding') {
        clock.advance(8_000)
        runner.advanceManual()
        if (creditedAfterFirstHold < 0) {
          creditedAfterFirstHold = runner.getSnapshot().globalShuttle
        }
      } else {
        clock.runAll()
      }
    }

    // Credited per hold as it is finished, not all at once at the end.
    expect(creditedAfterFirstHold).toBe(2)
    expect(runner.getStatus()).toBe('complete')
    expect(runner.getSnapshot().globalShuttle).toBe(12)
  })

  it('does not credit a manual hold the user never finished', () => {
    const compiled = compileWorkout(TURN_TECHNIQUE, NO_COUNTDOWN)
    const clock = new FakeClock(0)
    const runner = new WorkoutRunner({ compiled, clock })

    runner.start()
    expect(runner.getStatus()).toBe('holding')
    clock.advance(4_000)
    runner.stop()

    expect(runner.getSnapshot().globalShuttle).toBe(0)
  })

  /**
   * The compiler numbers `event.globalShuttle` over TIMED shuttles only, and it
   * is an absolute number rather than an increment. Folding manual shuttles
   * into the same counter would make the total go BACKWARDS here: 2 after the
   * hold, then the first timed shuttle arrives carrying `globalShuttle: 1`.
   */
  it('never regresses the count in a workout that mixes manual and timed steps', () => {
    const compiled = compileWorkout(
      makeWorkout([manualStep('turns', 2), restStep(30_000), shuttlesStep(5, 3)]),
      NO_COUNTDOWN,
    )
    const clock = new FakeClock(500)
    const runner = new WorkoutRunner({ compiled, clock })
    const seen: number[] = []
    runner.addListener(() => seen.push(runner.getSnapshot().globalShuttle))

    runner.start()
    expect(runner.getStatus()).toBe('holding')
    clock.advance(9_000)
    runner.advanceManual()
    expect(runner.getSnapshot().globalShuttle).toBe(2)
    clock.runAll()

    expect(runner.getStatus()).toBe('complete')
    expect(compiled.totalShuttles).toBe(5)
    expect(runner.getSnapshot().globalShuttle).toBe(5)
    // Monotonic the whole way through — never 2 -> 1.
    for (let i = 1; i < seen.length; i += 1) {
      expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1])
    }
  })
})

describe('WorkoutRunner — listeners', () => {
  it('unsubscribes cleanly', () => {
    const { clock, runner } = harness(makeWorkout([shuttlesStep(5, 4)]))
    const seen: string[] = []
    const off = runner.addListener((n) => {
      if (n.type === 'event') seen.push(n.event.kind)
    })
    runner.start()
    clock.runUntil(1234 + I5 + 1)
    expect(seen).toHaveLength(1)
    off()
    clock.runAll()
    expect(seen).toHaveLength(1)
  })

  it('keeps timing alive even if a listener throws', () => {
    const compiled = compileWorkout(makeWorkout([shuttlesStep(5, 3)]), NO_COUNTDOWN)
    const clock = new FakeClock(0)
    const runner = new WorkoutRunner({ compiled, clock })
    const good: number[] = []
    runner.addListener((n) => {
      if (n.type === 'event' && n.event.kind === 'shuttle') {
        good.push(n.event.globalShuttle as number)
        if (n.event.globalShuttle === 1) throw new Error('audio blew up')
      }
    })

    expect(() => {
      runner.start()
      clock.runAll()
    }).toThrow('audio blew up')
    // The throw happened, but the next wake was still armed, so the rest ran.
    clock.runAll()
    expect(good).toEqual([1, 2, 3])
    expect(runner.getStatus()).toBe('complete')
  })

  it('emits status transitions', () => {
    const { clock, runner, statuses } = harness(makeWorkout([shuttlesStep(6, 2)]))
    runner.start()
    runner.pause()
    runner.resume()
    clock.runAll()
    expect(statuses).toEqual(['running', 'paused', 'running', 'complete'])
    expect(I6).toBeGreaterThan(0)
  })
})
