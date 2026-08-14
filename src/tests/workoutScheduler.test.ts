import { describe, expect, it } from 'vitest'
import { shuttleIntervalMs } from '../engine/hamrTiming'
import type { ScheduledEvent, Workout } from '../engine/workoutScheduler'
import {
  compileWorkout,
  compileWorkoutEvents,
  isValidWorkout,
  manualStep,
  restStep,
  shuttlesStep,
  stepRoundIndices,
  summarizeWorkout,
  validateWorkout,
} from '../engine/workoutScheduler'

const NO_COUNTDOWN = { countdownSeconds: 0 }

function makeWorkout(steps: Workout['steps'], name = 'test'): Workout {
  return { id: `test.${name}`, name, steps, builtIn: false }
}

const kindsOf = (events: ScheduledEvent[]): string[] => events.map((e) => e.kind)
const onlyKind = (events: ScheduledEvent[], kind: string): ScheduledEvent[] =>
  events.filter((e) => e.kind === kind)

describe('compileWorkout — shuttle steps', () => {
  const workout = makeWorkout([shuttlesStep(5, 6), shuttlesStep(6, 2)], 'l5l6')

  it('emits exactly 8 shuttle events for L5x6 + L6x2', () => {
    const events = compileWorkoutEvents(workout, NO_COUNTDOWN)
    const shuttles = onlyKind(events, 'shuttle')
    expect(shuttles).toHaveLength(8)
    expect(shuttles.map((e) => e.level)).toEqual([5, 5, 5, 5, 5, 5, 6, 6])
    expect(shuttles.map((e) => e.globalShuttle)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(shuttles.map((e) => e.shuttleInStep)).toEqual([1, 2, 3, 4, 5, 6, 1, 2])
    expect(shuttles.map((e) => e.shuttleInLevel)).toEqual([1, 2, 3, 4, 5, 6, 1, 2])
    expect(shuttles.map((e) => e.stepIndex)).toEqual([0, 0, 0, 0, 0, 0, 1, 1])
  })

  it('emits exactly one levelChange, at the L5 -> L6 transition', () => {
    const events = compileWorkoutEvents(workout, NO_COUNTDOWN)
    const changes = onlyKind(events, 'levelChange')
    expect(changes).toHaveLength(1)
    expect(changes[0].level).toBe(6)
    expect(changes[0].meta).toMatchObject({ fromLevel: 5, toLevel: 6 })
    expect(changes[0].atMs).toBeCloseTo(6 * shuttleIntervalMs(5), 9)
  })

  it('orders the whole timeline correctly', () => {
    const events = compileWorkoutEvents(workout, NO_COUNTDOWN)
    expect(kindsOf(events)).toEqual([
      'shuttle',
      'shuttle',
      'shuttle',
      'shuttle',
      'shuttle',
      'shuttle',
      'levelChange',
      'shuttle',
      'shuttle',
      'complete',
    ])
  })

  it('fires the first shuttle ONE full interval after the step starts', () => {
    const events = compileWorkoutEvents(workout, NO_COUNTDOWN)
    const shuttles = onlyKind(events, 'shuttle')
    // The beep marks arrival at the far line, so nothing fires at t=0.
    expect(shuttles[0].atMs).toBeCloseTo(shuttleIntervalMs(5), 9)
    expect(shuttles[0].atMs).toBeGreaterThan(0)
  })

  it('spaces shuttles by exactly the level interval, with no accumulated error', () => {
    const events = compileWorkoutEvents(workout, NO_COUNTDOWN)
    const shuttles = onlyKind(events, 'shuttle')
    const i5 = shuttleIntervalMs(5)
    const i6 = shuttleIntervalMs(6)
    for (let n = 0; n < 6; n += 1) {
      expect(shuttles[n].atMs).toBeCloseTo((n + 1) * i5, 9)
    }
    expect(shuttles[6].atMs).toBeCloseTo(6 * i5 + i6, 9)
    expect(shuttles[7].atMs).toBeCloseTo(6 * i5 + 2 * i6, 9)
  })

  it('never emits a levelChange for the first shuttle step', () => {
    const events = compileWorkoutEvents(makeWorkout([shuttlesStep(5, 3)]), NO_COUNTDOWN)
    expect(onlyKind(events, 'levelChange')).toHaveLength(0)
  })

  it('emits no levelChange when the same level resumes after a rest', () => {
    const events = compileWorkoutEvents(
      makeWorkout([shuttlesStep(5, 3), restStep(30_000), shuttlesStep(5, 3)]),
      NO_COUNTDOWN,
    )
    expect(onlyKind(events, 'levelChange')).toHaveLength(0)
  })

  it('finishes with a complete event at the end of the last shuttle', () => {
    const compiled = compileWorkout(workout, NO_COUNTDOWN)
    const last = compiled.events[compiled.events.length - 1]
    expect(last.kind).toBe('complete')
    expect(last.atMs).toBeCloseTo(6 * shuttleIntervalMs(5) + 2 * shuttleIntervalMs(6), 9)
    expect(last.atMs).toBeCloseTo(compiled.totalDurationMs, 9)
  })
})

describe('compileWorkout — countdown', () => {
  it('puts 3-2-1-GO at the head of the timeline', () => {
    const compiled = compileWorkout(makeWorkout([shuttlesStep(5, 2)]))
    const countdown = onlyKind(compiled.events, 'countdown')
    expect(countdown).toHaveLength(4)
    expect(countdown.map((e) => e.atMs)).toEqual([0, 1000, 2000, 3000])
    expect(countdown.map((e) => e.meta?.label)).toEqual(['3', '2', '1', 'GO'])
    expect(compiled.startOffsetMs).toBe(3000)
  })

  it('offsets the first shuttle by the countdown plus one interval', () => {
    const compiled = compileWorkout(makeWorkout([shuttlesStep(5, 2)]))
    const shuttles = onlyKind(compiled.events, 'shuttle')
    expect(shuttles[0].atMs).toBeCloseTo(3000 + shuttleIntervalMs(5), 9)
  })

  it('supports disabling the countdown entirely', () => {
    const compiled = compileWorkout(makeWorkout([shuttlesStep(5, 2)]), NO_COUNTDOWN)
    expect(onlyKind(compiled.events, 'countdown')).toHaveLength(0)
    expect(compiled.startOffsetMs).toBe(0)
  })
})

describe('compileWorkout — rest steps', () => {
  it('emits restStart, the full warning ladder, and restEnd for a 2:00 rest', () => {
    const events = compileWorkoutEvents(
      makeWorkout([shuttlesStep(5, 1), restStep(120_000), shuttlesStep(5, 1)]),
      NO_COUNTDOWN,
    )
    const start = onlyKind(events, 'restStart')
    const warnings = onlyKind(events, 'restWarning')
    const end = onlyKind(events, 'restEnd')
    expect(start).toHaveLength(1)
    expect(end).toHaveLength(1)
    expect(warnings.map((e) => e.meta?.secondsRemaining)).toEqual([30, 10, 5, 4, 3, 2, 1])

    const base = start[0].atMs
    expect(warnings.map((e) => e.atMs - base)).toEqual([
      90_000, 110_000, 115_000, 116_000, 117_000, 118_000, 119_000,
    ])
    expect(end[0].atMs - base).toBe(120_000)
  })

  it('skips warnings longer than the rest itself', () => {
    const events = compileWorkoutEvents(
      makeWorkout([shuttlesStep(5, 1), restStep(20_000)]),
      NO_COUNTDOWN,
    )
    expect(onlyKind(events, 'restWarning').map((e) => e.meta?.secondsRemaining)).toEqual([
      10, 5, 4, 3, 2, 1,
    ])
  })

  it('keeps a warning that exactly equals the rest duration', () => {
    const events = compileWorkoutEvents(
      makeWorkout([shuttlesStep(5, 1), restStep(30_000)]),
      NO_COUNTDOWN,
    )
    const warnings = onlyKind(events, 'restWarning')
    expect(warnings[0].meta?.secondsRemaining).toBe(30)
    // ...and it lands on the restStart moment, after it, not before.
    const start = onlyKind(events, 'restStart')[0]
    expect(warnings[0].atMs).toBe(start.atMs)
    expect(events.indexOf(warnings[0])).toBeGreaterThan(events.indexOf(start))
  })

  it('emits only the warnings that fit a 3 s rest', () => {
    const events = compileWorkoutEvents(
      makeWorkout([shuttlesStep(5, 1), restStep(3000)]),
      NO_COUNTDOWN,
    )
    expect(onlyKind(events, 'restWarning').map((e) => e.meta?.secondsRemaining)).toEqual([
      3, 2, 1,
    ])
  })

  it('tells the runner which level is coming next after the rest', () => {
    const events = compileWorkoutEvents(
      makeWorkout([shuttlesStep(5, 1), restStep(60_000), shuttlesStep(6, 1)]),
      NO_COUNTDOWN,
    )
    expect(onlyKind(events, 'restStart')[0].meta?.nextLevel).toBe(6)
  })
})

describe('compileWorkout — the halfway cue', () => {
  const workout = makeWorkout([shuttlesStep(5, 3)], 'halfway')
  const interval = shuttleIntervalMs(5)

  it('emits nothing extra unless it is asked for', () => {
    const events = compileWorkoutEvents(workout, NO_COUNTDOWN)
    expect(onlyKind(events, 'halfway')).toHaveLength(0)
  })

  it('puts one tick at the midpoint of every shuttle interval', () => {
    const events = compileWorkoutEvents(workout, { ...NO_COUNTDOWN, halfwayCue: true })
    const ticks = onlyKind(events, 'halfway')

    expect(ticks).toHaveLength(3)
    expect(ticks.map((e) => e.atMs)).toEqual([0.5, 1.5, 2.5].map((n) => n * interval))
    // Exactly half an interval before each beep, which is the 10 m mark.
    const shuttles = onlyKind(events, 'shuttle')
    ticks.forEach((tick, i) => {
      expect(shuttles[i].atMs - tick.atMs).toBeCloseTo(interval / 2, 9)
    })
  })

  it('never credits a tick as a completed shuttle', () => {
    const compiled = compileWorkout(workout, { ...NO_COUNTDOWN, halfwayCue: true })
    for (const tick of onlyKind(compiled.events, 'halfway')) {
      expect(tick.globalShuttle).toBeUndefined()
    }
    // Distance and shuttle totals are untouched by the extra events.
    expect(compiled.totalShuttles).toBe(3)
    expect(compiled.totalMeters).toBe(60)
  })

  it('interleaves tick and beep instead of reordering the timeline', () => {
    const events = compileWorkoutEvents(workout, { ...NO_COUNTDOWN, halfwayCue: true })
    expect(kindsOf(events)).toEqual([
      'halfway',
      'shuttle',
      'halfway',
      'shuttle',
      'halfway',
      'shuttle',
      'complete',
    ])
  })
})

describe('compileWorkout — manual steps', () => {
  const workout = makeWorkout(
    [manualStep('20m out, 20m back', 2), restStep(30_000), manualStep('20m out, 20m back', 2)],
    'turns',
  )

  it('emits no timed events for a manual step and records a hold instead', () => {
    const compiled = compileWorkout(workout, NO_COUNTDOWN)
    expect(onlyKind(compiled.events, 'shuttle')).toHaveLength(0)
    expect(compiled.manualHolds).toHaveLength(2)
    expect(compiled.manualHolds[0]).toEqual({
      stepIndex: 0,
      atMs: 0,
      label: '20m out, 20m back',
      count: 2,
    })
    expect(compiled.manualHolds[1].stepIndex).toBe(2)
  })

  it('consumes zero timeline time (its real length is user-decided)', () => {
    const compiled = compileWorkout(workout, NO_COUNTDOWN)
    expect(compiled.totalDurationMs).toBe(30_000)
    expect(compiled.totalShuttles).toBe(4)
    expect(compiled.totalMeters).toBe(80)
  })
})

describe('event list invariants', () => {
  it('is sorted by atMs and never negative', () => {
    const compiled = compileWorkout(
      makeWorkout([
        shuttlesStep(4, 3),
        shuttlesStep(5, 3),
        restStep(90_000),
        shuttlesStep(6, 3),
      ]),
    )
    for (let i = 1; i < compiled.events.length; i += 1) {
      expect(compiled.events[i].atMs).toBeGreaterThanOrEqual(compiled.events[i - 1].atMs)
    }
    expect(compiled.events.every((e) => e.atMs >= 0)).toBe(true)
  })

  it('numbers globalShuttle continuously across steps and rests', () => {
    const compiled = compileWorkout(
      makeWorkout([shuttlesStep(5, 2), restStep(10_000), shuttlesStep(6, 2)]),
      NO_COUNTDOWN,
    )
    expect(onlyKind(compiled.events, 'shuttle').map((e) => e.globalShuttle)).toEqual([
      1, 2, 3, 4,
    ])
  })

  it('handles an empty workout without throwing', () => {
    const compiled = compileWorkout(makeWorkout([]), NO_COUNTDOWN)
    expect(compiled.events).toHaveLength(1)
    expect(compiled.events[0].kind).toBe('complete')
    expect(compiled.totalDurationMs).toBe(0)
  })
})

describe('summarizeWorkout', () => {
  it('agrees with the compiled totals', () => {
    const workout = makeWorkout([
      shuttlesStep(5, 6),
      shuttlesStep(6, 2),
      restStep(120_000),
      shuttlesStep(5, 4),
    ])
    const summary = summarizeWorkout(workout)
    const compiled = compileWorkout(workout, NO_COUNTDOWN)
    expect(summary.totalShuttles).toBe(12)
    expect(summary.totalMeters).toBe(240)
    expect(summary.levelsTrained).toEqual([5, 6])
    expect(summary.totalRestMs).toBe(120_000)
    expect(summary.roundCount).toBe(2)
    expect(summary.totalShuttles).toBe(compiled.totalShuttles)
    expect(summary.totalMeters).toBe(compiled.totalMeters)
    expect(summary.estimatedDurationMs).toBeCloseTo(compiled.totalDurationMs, 6)
  })

  it('separates timed shuttles from self-paced ones', () => {
    const summary = summarizeWorkout(makeWorkout([shuttlesStep(5, 4), manualStep('turns', 2)]))
    expect(summary.timedShuttles).toBe(4)
    expect(summary.manualShuttles).toBe(2)
    expect(summary.totalShuttles).toBe(6)
  })
})

describe('stepRoundIndices', () => {
  it('assigns a rest to the round it closes', () => {
    const workout = makeWorkout([
      shuttlesStep(5, 6),
      shuttlesStep(6, 2),
      restStep(120_000),
      shuttlesStep(5, 5),
    ])
    expect(stepRoundIndices(workout)).toEqual([0, 0, 0, 1])
  })
})

describe('validateWorkout', () => {
  it('accepts a well-formed workout', () => {
    expect(isValidWorkout(makeWorkout([shuttlesStep(5, 6), restStep(60_000)]))).toBe(true)
  })

  it('rejects bad levels, counts and empty step lists', () => {
    expect(validateWorkout(makeWorkout([shuttlesStep(0, 6)]))[0].message).toMatch(/1-21/)
    expect(validateWorkout(makeWorkout([shuttlesStep(22, 6)]))[0].message).toMatch(/1-21/)
    expect(validateWorkout(makeWorkout([shuttlesStep(5, 0)]))[0].message).toMatch(/count/)
    expect(validateWorkout(makeWorkout([restStep(-5)]))[0].message).toMatch(/Rest/)
    expect(validateWorkout(makeWorkout([]))[0].message).toMatch(/at least one step/)
    expect(validateWorkout({ ...makeWorkout([shuttlesStep(5, 1)]), name: '' })[0].message).toMatch(
      /name/,
    )
  })
})
