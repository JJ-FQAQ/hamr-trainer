import { describe, expect, it } from 'vitest'
import { HAMR_LEVELS, TOTAL_HAMR_SHUTTLES } from '../data/hamrLevels'
import {
  BUILT_IN_WORKOUTS,
  FULL_HAMR_SIMULATION,
  L5_L6_BRIDGE,
  LEVEL_5_REPEATS,
  LEVEL_6_EXPOSURE,
  PROGRESSIVE_HAMR,
  TURN_TECHNIQUE,
  getBuiltInWorkout,
} from '../data/presets'
import { levelDurationMs, shuttleIntervalMs } from '../engine/hamrTiming'
import { compileWorkout, isValidWorkout, summarizeWorkout } from '../engine/workoutScheduler'

const NO_COUNTDOWN = { countdownSeconds: 0 }

describe('built-in catalogue', () => {
  it('ships six workouts with unique ids, all marked built-in', () => {
    expect(BUILT_IN_WORKOUTS).toHaveLength(6)
    const ids = BUILT_IN_WORKOUTS.map((w) => w.id)
    expect(new Set(ids).size).toBe(6)
    expect(BUILT_IN_WORKOUTS.every((w) => w.builtIn)).toBe(true)
    expect(BUILT_IN_WORKOUTS.every((w) => w.steps.length > 0)).toBe(true)
  })

  it('validates and compiles every preset', () => {
    for (const workout of BUILT_IN_WORKOUTS) {
      expect(isValidWorkout(workout)).toBe(true)
      const compiled = compileWorkout(workout)
      expect(compiled.events.length).toBeGreaterThan(0)
      expect(compiled.events[compiled.events.length - 1].kind).toBe('complete')
    }
  })

  it('looks up by id', () => {
    expect(getBuiltInWorkout('builtin.l5-l6-bridge')).toBe(L5_L6_BRIDGE)
    expect(getBuiltInWorkout('nope')).toBeUndefined()
  })
})

describe('L5 -> L6 Bridge (flagship)', () => {
  it('totals 24 shuttles and 480 m', () => {
    const summary = summarizeWorkout(L5_L6_BRIDGE)
    expect(summary.totalShuttles).toBe(24)
    expect(summary.totalMeters).toBe(480)

    const compiled = compileWorkout(L5_L6_BRIDGE)
    expect(compiled.totalShuttles).toBe(24)
    expect(compiled.totalMeters).toBe(480)
    expect(
      compiled.events.filter((e) => e.kind === 'shuttle'),
    ).toHaveLength(24)
  })

  it('shifts volume from L5 to L6 across three rounds (6+2, 5+3, 4+4)', () => {
    const shuttleSteps = L5_L6_BRIDGE.steps.filter((s) => s.type === 'shuttles')
    expect(shuttleSteps.map((s) => [s.level, s.count])).toEqual([
      [5, 6],
      [6, 2],
      [5, 5],
      [6, 3],
      [5, 4],
      [6, 4],
    ])
    const l5 = shuttleSteps.filter((s) => s.level === 5).reduce((n, s) => n + s.count, 0)
    const l6 = shuttleSteps.filter((s) => s.level === 6).reduce((n, s) => n + s.count, 0)
    expect(l5).toBe(15)
    expect(l6).toBe(9)
    expect(l5 + l6).toBe(24)
  })

  it('rests 2:00 twice, with no trailing rest', () => {
    const rests = L5_L6_BRIDGE.steps.filter((s) => s.type === 'rest')
    expect(rests.map((r) => r.durationMs)).toEqual([120_000, 120_000])
    expect(L5_L6_BRIDGE.steps[L5_L6_BRIDGE.steps.length - 1].type).toBe('shuttles')
  })

  it('changes level five times (5-6, 6-5, 5-6, 6-5, 5-6)', () => {
    const changes = compileWorkout(L5_L6_BRIDGE).events.filter((e) => e.kind === 'levelChange')
    expect(changes.map((e) => e.level)).toEqual([6, 5, 6, 5, 6])
  })
})

describe('Level 5 Repeats', () => {
  it('runs 3 x 8 at Level 5 with 2:00 rests and no trailing rest', () => {
    const summary = summarizeWorkout(LEVEL_5_REPEATS)
    expect(summary.totalShuttles).toBe(24)
    expect(summary.totalMeters).toBe(480)
    expect(summary.levelsTrained).toEqual([5])
    expect(summary.roundCount).toBe(3)
    expect(LEVEL_5_REPEATS.steps.filter((s) => s.type === 'rest')).toHaveLength(2)
    expect(LEVEL_5_REPEATS.steps[LEVEL_5_REPEATS.steps.length - 1].type).toBe('shuttles')
    // one level throughout, so no level change is announced
    expect(
      compileWorkout(LEVEL_5_REPEATS).events.filter((e) => e.kind === 'levelChange'),
    ).toHaveLength(0)
  })
})

describe('Level 6 Exposure', () => {
  it('runs 4 x 4 at Level 6 with 1:30 rests', () => {
    const summary = summarizeWorkout(LEVEL_6_EXPOSURE)
    expect(summary.totalShuttles).toBe(16)
    expect(summary.totalMeters).toBe(320)
    expect(summary.levelsTrained).toEqual([6])
    expect(summary.roundCount).toBe(4)
    const rests = LEVEL_6_EXPOSURE.steps.filter((s) => s.type === 'rest')
    expect(rests.map((r) => r.durationMs)).toEqual([90_000, 90_000, 90_000])
  })
})

describe('Progressive HAMR', () => {
  it('ladders 4/5/6 then rests', () => {
    const summary = summarizeWorkout(PROGRESSIVE_HAMR)
    expect(summary.totalShuttles).toBe(12)
    expect(summary.totalMeters).toBe(240)
    expect(summary.levelsTrained).toEqual([4, 5, 6])
  })

  it('compiles to an exact event ordering', () => {
    const events = compileWorkout(PROGRESSIVE_HAMR, NO_COUNTDOWN).events
    expect(events.map((e) => e.kind)).toEqual([
      'shuttle',
      'shuttle',
      'shuttle',
      'shuttle',
      'levelChange',
      'shuttle',
      'shuttle',
      'shuttle',
      'shuttle',
      'levelChange',
      'shuttle',
      'shuttle',
      'shuttle',
      'shuttle',
      'restStart',
      'restWarning',
      'restWarning',
      'restWarning',
      'restWarning',
      'restWarning',
      'restWarning',
      'restWarning',
      'restEnd',
      'complete',
    ])
    expect(events.filter((e) => e.kind === 'shuttle').map((e) => e.level)).toEqual([
      4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6,
    ])
    expect(events.filter((e) => e.kind === 'levelChange').map((e) => e.level)).toEqual([5, 6])
  })

  it('places every event at the right absolute offset', () => {
    const events = compileWorkout(PROGRESSIVE_HAMR, NO_COUNTDOWN).events
    const i4 = shuttleIntervalMs(4)
    const i5 = shuttleIntervalMs(5)
    const i6 = shuttleIntervalMs(6)
    const shuttles = events.filter((e) => e.kind === 'shuttle')
    const expected = [
      i4, 2 * i4, 3 * i4, 4 * i4,
      4 * i4 + i5, 4 * i4 + 2 * i5, 4 * i4 + 3 * i5, 4 * i4 + 4 * i5,
      4 * i4 + 4 * i5 + i6,
      4 * i4 + 4 * i5 + 2 * i6,
      4 * i4 + 4 * i5 + 3 * i6,
      4 * i4 + 4 * i5 + 4 * i6,
    ]
    shuttles.forEach((e, i) => expect(e.atMs).toBeCloseTo(expected[i], 9))

    const workEnd = 4 * i4 + 4 * i5 + 4 * i6
    const restStart = events.find((e) => e.kind === 'restStart')
    const restEnd = events.find((e) => e.kind === 'restEnd')
    expect(restStart?.atMs).toBeCloseTo(workEnd, 9)
    expect(restEnd?.atMs).toBeCloseTo(workEnd + 120_000, 9)
  })
})

describe('Turn Technique', () => {
  it('is 6 self-paced rounds with 30 s rests and no HAMR timing', () => {
    const manuals = TURN_TECHNIQUE.steps.filter((s) => s.type === 'manual')
    const rests = TURN_TECHNIQUE.steps.filter((s) => s.type === 'rest')
    expect(manuals).toHaveLength(6)
    expect(rests).toHaveLength(5)
    expect(rests.every((r) => r.durationMs === 30_000)).toBe(true)
    expect(TURN_TECHNIQUE.steps.some((s) => s.type === 'shuttles')).toBe(false)

    const summary = summarizeWorkout(TURN_TECHNIQUE)
    expect(summary.manualShuttles).toBe(12)
    expect(summary.timedShuttles).toBe(0)
    expect(summary.totalMeters).toBe(240)

    const compiled = compileWorkout(TURN_TECHNIQUE, NO_COUNTDOWN)
    expect(compiled.manualHolds).toHaveLength(6)
    expect(compiled.events.filter((e) => e.kind === 'shuttle')).toHaveLength(0)
  })
})

describe('Full HAMR Simulation', () => {
  it('is generated straight from the protocol table', () => {
    expect(FULL_HAMR_SIMULATION.steps).toHaveLength(21)
    expect(
      FULL_HAMR_SIMULATION.steps.map((s) => (s.type === 'shuttles' ? [s.level, s.count] : null)),
    ).toEqual(HAMR_LEVELS.map((l) => [l.level, l.shuttles]))
    expect(FULL_HAMR_SIMULATION.steps.some((s) => s.type === 'rest')).toBe(false)
  })

  it('totals 249 shuttles / 4980 m and 20 level changes', () => {
    const summary = summarizeWorkout(FULL_HAMR_SIMULATION)
    expect(summary.totalShuttles).toBe(TOTAL_HAMR_SHUTTLES)
    expect(summary.totalShuttles).toBe(249)
    expect(summary.totalMeters).toBe(4980)

    const compiled = compileWorkout(FULL_HAMR_SIMULATION, NO_COUNTDOWN)
    const shuttles = compiled.events.filter((e) => e.kind === 'shuttle')
    expect(shuttles).toHaveLength(249)
    expect(shuttles[shuttles.length - 1].globalShuttle).toBe(249)
    expect(shuttles[shuttles.length - 1].level).toBe(21)
    expect(compiled.events.filter((e) => e.kind === 'levelChange')).toHaveLength(20)
  })

  it('runs as long as the sum of every level duration', () => {
    const expected = HAMR_LEVELS.reduce((ms, l) => ms + levelDurationMs(l.level), 0)
    const compiled = compileWorkout(FULL_HAMR_SIMULATION, NO_COUNTDOWN)
    expect(compiled.totalDurationMs).toBeCloseTo(expected, 6)
    // sanity: a full HAMR is roughly 20-22 minutes of running
    expect(compiled.totalDurationMs / 60_000).toBeGreaterThan(19)
    expect(compiled.totalDurationMs / 60_000).toBeLessThan(23)
  })

  it('puts global shuttle 42 at Level 6 in the compiled timeline too', () => {
    const compiled = compileWorkout(FULL_HAMR_SIMULATION, NO_COUNTDOWN)
    const shuttles = compiled.events.filter((e) => e.kind === 'shuttle')
    expect(shuttles[40]).toMatchObject({ globalShuttle: 41, level: 5, shuttleInLevel: 9 })
    expect(shuttles[41]).toMatchObject({ globalShuttle: 42, level: 6, shuttleInLevel: 1 })
  })
})
