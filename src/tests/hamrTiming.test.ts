import { describe, expect, it } from 'vitest'
import { HAMR_LEVELS, MAX_LEVEL, TOTAL_HAMR_SHUTTLES } from '../data/hamrLevels'
import {
  SHUTTLE_METERS,
  cumulativeShuttlesThroughLevel,
  displayIntervalSeconds,
  elapsedMsAtGlobalShuttle,
  firstGlobalShuttleOfLevel,
  formatDistance,
  formatDuration,
  formatIntervalSeconds,
  levelDurationMs,
  metersToShuttles,
  shuttleIntervalMs,
  shuttleIntervalSeconds,
  shuttleToLevel,
  shuttlesToKm,
  shuttlesToMeters,
} from '../engine/hamrTiming'

describe('protocol table', () => {
  it('has 21 levels with strictly increasing speed', () => {
    expect(HAMR_LEVELS).toHaveLength(21)
    for (let i = 1; i < HAMR_LEVELS.length; i += 1) {
      expect(HAMR_LEVELS[i].speedKmh).toBeGreaterThan(HAMR_LEVELS[i - 1].speedKmh)
      expect(HAMR_LEVELS[i].shuttles).toBeGreaterThanOrEqual(HAMR_LEVELS[i - 1].shuttles)
    }
  })

  it('matches the published shuttle counts and speeds', () => {
    const expected: Array<[number, number, number]> = [
      [1, 7, 8.5],
      [2, 8, 9.0],
      [3, 8, 9.5],
      [4, 9, 10.0],
      [5, 9, 10.5],
      [6, 10, 11.0],
      [7, 10, 11.5],
      [8, 11, 12.0],
      [9, 11, 12.5],
      [10, 11, 13.0],
      [11, 12, 13.5],
      [12, 12, 14.0],
      [13, 13, 14.5],
      [14, 13, 15.0],
      [15, 14, 15.5],
      [16, 14, 16.0],
      [17, 14, 16.5],
      [18, 15, 17.0],
      [19, 15, 17.5],
      [20, 16, 18.0],
      [21, 17, 18.5],
    ]
    expect(HAMR_LEVELS.map((l) => [l.level, l.shuttles, l.speedKmh])).toEqual(expected)
  })

  it('totals 249 shuttles / 4980 m for the full protocol', () => {
    expect(TOTAL_HAMR_SHUTTLES).toBe(249)
    expect(shuttlesToMeters(TOTAL_HAMR_SHUTTLES)).toBe(4980)
  })
})

describe('shuttleIntervalMs', () => {
  it('gives ~6857 ms at Level 5 and ~6545 ms at Level 6', () => {
    expect(Math.abs(shuttleIntervalMs(5) - 6857)).toBeLessThan(1)
    expect(Math.abs(shuttleIntervalMs(6) - 6545)).toBeLessThan(1)
  })

  it('keeps full float precision — never pre-rounded', () => {
    expect(shuttleIntervalMs(5)).toBeCloseTo(6857.142857142857, 9)
    expect(shuttleIntervalMs(6)).toBeCloseTo(6545.454545454545, 9)
    expect(shuttleIntervalMs(5)).not.toBe(6857)
    expect(shuttleIntervalMs(5)).not.toBe(6860)
    expect(Number.isInteger(shuttleIntervalMs(5))).toBe(false)
  })

  it('equals 72000 / speedKmh for EVERY level', () => {
    for (const level of HAMR_LEVELS) {
      expect(shuttleIntervalMs(level.level)).toBe(72_000 / level.speedKmh)
      // seconds is ms/1000, which can sit 1 ULP off a direct 72/speed division
      expect(shuttleIntervalSeconds(level.level)).toBeCloseTo(72 / level.speedKmh, 12)
    }
  })

  it('shrinks monotonically as the level rises', () => {
    for (let l = 2; l <= MAX_LEVEL; l += 1) {
      expect(shuttleIntervalMs(l)).toBeLessThan(shuttleIntervalMs(l - 1))
    }
  })

  it('rejects out-of-range levels', () => {
    expect(() => shuttleIntervalMs(0)).toThrow(RangeError)
    expect(() => shuttleIntervalMs(22)).toThrow(RangeError)
    expect(() => shuttleIntervalMs(5.5)).toThrow(RangeError)
  })

  it('derives level duration from the interval', () => {
    expect(levelDurationMs(5)).toBe(9 * shuttleIntervalMs(5))
    expect(levelDurationMs(6)).toBe(10 * shuttleIntervalMs(6))
  })
})

describe('cumulativeShuttlesThroughLevel', () => {
  it('matches the protocol running totals', () => {
    expect(cumulativeShuttlesThroughLevel(0)).toBe(0)
    expect(cumulativeShuttlesThroughLevel(1)).toBe(7)
    expect(cumulativeShuttlesThroughLevel(2)).toBe(15)
    expect(cumulativeShuttlesThroughLevel(3)).toBe(23)
    expect(cumulativeShuttlesThroughLevel(4)).toBe(32)
    expect(cumulativeShuttlesThroughLevel(5)).toBe(41)
    expect(cumulativeShuttlesThroughLevel(6)).toBe(51)
    expect(cumulativeShuttlesThroughLevel(21)).toBe(249)
  })

  it('is the running sum of the table at every level', () => {
    let sum = 0
    for (const l of HAMR_LEVELS) {
      sum += l.shuttles
      expect(cumulativeShuttlesThroughLevel(l.level)).toBe(sum)
    }
  })

  it('reports the first global shuttle of each level', () => {
    expect(firstGlobalShuttleOfLevel(1)).toBe(1)
    expect(firstGlobalShuttleOfLevel(2)).toBe(8)
    expect(firstGlobalShuttleOfLevel(5)).toBe(33)
    expect(firstGlobalShuttleOfLevel(6)).toBe(42)
  })
})

describe('shuttleToLevel', () => {
  it('puts global shuttle 42 at Level 6, shuttle 1', () => {
    expect(shuttleToLevel(42)).toEqual({ level: 6, shuttleWithinLevel: 1 })
  })

  it('resolves both sides of every level boundary', () => {
    // [globalShuttle, level, shuttleWithinLevel] — last of a level then first of the next.
    const cases: Array<[number, number, number]> = [
      [1, 1, 1],
      [7, 1, 7],
      [8, 2, 1],
      [15, 2, 8],
      [16, 3, 1],
      [23, 3, 8],
      [24, 4, 1],
      [32, 4, 9],
      [33, 5, 1],
      [41, 5, 9],
      [42, 6, 1],
      [51, 6, 10],
      [52, 7, 1],
      [249, 21, 17],
    ]
    for (const [global, level, within] of cases) {
      expect(shuttleToLevel(global)).toEqual({ level, shuttleWithinLevel: within })
    }
  })

  it('round-trips against cumulativeShuttlesThroughLevel for every level', () => {
    for (const l of HAMR_LEVELS) {
      const first = cumulativeShuttlesThroughLevel(l.level - 1) + 1
      const last = cumulativeShuttlesThroughLevel(l.level)
      expect(shuttleToLevel(first)).toEqual({ level: l.level, shuttleWithinLevel: 1 })
      expect(shuttleToLevel(last)).toEqual({
        level: l.level,
        shuttleWithinLevel: l.shuttles,
      })
    }
  })

  it('rejects shuttles outside the protocol', () => {
    expect(() => shuttleToLevel(0)).toThrow(RangeError)
    expect(() => shuttleToLevel(-3)).toThrow(RangeError)
    expect(() => shuttleToLevel(250)).toThrow(RangeError)
    expect(() => shuttleToLevel(4.5)).toThrow(RangeError)
  })

  it('accumulates elapsed time across a continuous protocol run', () => {
    expect(elapsedMsAtGlobalShuttle(1)).toBe(shuttleIntervalMs(1))
    expect(elapsedMsAtGlobalShuttle(7)).toBeCloseTo(7 * shuttleIntervalMs(1), 6)
    expect(elapsedMsAtGlobalShuttle(8)).toBeCloseTo(
      7 * shuttleIntervalMs(1) + shuttleIntervalMs(2),
      6,
    )
  })
})

describe('distance helpers', () => {
  it('uses a 20 m shuttle', () => {
    expect(SHUTTLE_METERS).toBe(20)
    expect(shuttlesToMeters(24)).toBe(480)
    expect(shuttlesToKm(50)).toBe(1)
    expect(metersToShuttles(480)).toBe(24)
  })
})

describe('display helpers', () => {
  it('rounds for the UI without touching the timing value', () => {
    expect(displayIntervalSeconds(5)).toBe(6.86)
    expect(displayIntervalSeconds(6)).toBe(6.55)
    expect(formatIntervalSeconds(5)).toBe('6.86')
    expect(formatIntervalSeconds(6)).toBe('6.55')
    // the rounded display value is NOT what scheduling uses
    expect(displayIntervalSeconds(5) * 1000).not.toBe(shuttleIntervalMs(5))
  })

  it('formats durations and distances', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(65_000)).toBe('1:05')
    expect(formatDuration(120_000)).toBe('2:00')
    expect(formatDuration(3_725_000)).toBe('1:02:05')
    expect(formatDistance(480)).toBe('480 m')
    expect(formatDistance(4980)).toBe('4.98 km')
  })
})
