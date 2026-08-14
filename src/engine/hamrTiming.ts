/**
 * hamrTiming.ts — pure timing + distance math for the HAMR protocol.
 *
 * Every function here is side-effect free and deterministic. No clocks, no
 * timers, no storage, no DOM.
 *
 * HARD RULE of this module: the numbers used for scheduling are NEVER rounded.
 * `shuttleIntervalMs(5)` is 6857.142857142857, not 6857 and not 6.86 s. Rounding
 * a 6857.142857 ms interval down to 6857 ms loses 0.14 ms per shuttle, which is
 * only 34 ms over a full 249-shuttle protocol run, but rounding to 6.86 s loses
 * 2.86 ms per shuttle and 0.7 s over the run — enough to put the beep on the
 * wrong side of the line late in a test. Rounding happens exactly once, in the
 * display helpers at the bottom, and never feeds back into scheduling.
 */

import {
  HAMR_LEVELS,
  MAX_LEVEL,
  MIN_LEVEL,
  getLevel,
  isValidLevel,
} from '../data/hamrLevels'

/** One shuttle = one 20 m length of the course. */
export const SHUTTLE_METERS = 20

/**
 * ms per hour * (SHUTTLE_METERS / 1000 km).
 * 3_600_000 * 0.020 = 72_000, so intervalMs = MS_KM_PER_HOUR_FACTOR / speedKmh.
 */
export const MS_PER_SHUTTLE_AT_1_KMH = 72_000

/**
 * Time the runner is allowed for one 20 m shuttle at `level`, in milliseconds,
 * full float precision.
 *
 * Level 5 (10.5 km/h) -> 6857.142857142857 ms
 * Level 6 (11.0 km/h) -> 6545.454545454545 ms
 */
export function shuttleIntervalMs(level: number): number {
  return MS_PER_SHUTTLE_AT_1_KMH / getLevel(level).speedKmh
}

/** Same value in seconds, still unrounded. Do not use this for display. */
export function shuttleIntervalSeconds(level: number): number {
  return shuttleIntervalMs(level) / 1000
}

/** Wall-clock duration of a full protocol level (all of its shuttles). */
export function levelDurationMs(level: number): number {
  const l = getLevel(level)
  return l.shuttles * shuttleIntervalMs(level)
}

/**
 * Total shuttles completed once `level` has been finished.
 * L1=7, L2=15, L3=23, L4=32, L5=41, L6=51 ... L21=249.
 * `cumulativeShuttlesThroughLevel(0)` is 0 by definition.
 */
export function cumulativeShuttlesThroughLevel(level: number): number {
  if (level < MIN_LEVEL) return 0
  const capped = Math.min(Math.floor(level), MAX_LEVEL)
  let total = 0
  for (let i = MIN_LEVEL; i <= capped; i += 1) {
    total += HAMR_LEVELS[i - MIN_LEVEL].shuttles
  }
  return total
}

/** Global shuttle number (1-indexed) of the FIRST shuttle of `level`. */
export function firstGlobalShuttleOfLevel(level: number): number {
  return cumulativeShuttlesThroughLevel(level - 1) + 1
}

export interface ShuttleLocation {
  level: number
  /** 1-indexed position of this shuttle inside its own level. */
  shuttleWithinLevel: number
}

/**
 * Inverse of `cumulativeShuttlesThroughLevel`: map a 1-indexed global shuttle
 * number from a continuous protocol run onto its level.
 *
 * Global shuttle 41 -> Level 5, shuttle 9 of 9 (last of L5)
 * Global shuttle 42 -> Level 6, shuttle 1 of 10
 *
 * Throws if the number is below 1 or past the end of the protocol (249).
 */
export function shuttleToLevel(globalShuttleNumber: number): ShuttleLocation {
  if (!Number.isInteger(globalShuttleNumber) || globalShuttleNumber < 1) {
    throw new RangeError(
      `global shuttle number must be an integer >= 1, got ${globalShuttleNumber}`,
    )
  }
  let remaining = globalShuttleNumber
  for (const l of HAMR_LEVELS) {
    if (remaining <= l.shuttles) {
      return { level: l.level, shuttleWithinLevel: remaining }
    }
    remaining -= l.shuttles
  }
  throw new RangeError(
    `global shuttle number ${globalShuttleNumber} is past the end of the protocol`,
  )
}

/**
 * Cumulative elapsed time at the moment the runner ARRIVES at the far line on
 * `globalShuttleNumber`, running the protocol continuously from Level 1.
 */
export function elapsedMsAtGlobalShuttle(globalShuttleNumber: number): number {
  const { level, shuttleWithinLevel } = shuttleToLevel(globalShuttleNumber)
  let ms = 0
  for (let l = MIN_LEVEL; l < level; l += 1) ms += levelDurationMs(l)
  return ms + shuttleWithinLevel * shuttleIntervalMs(level)
}

/* ---------------------------------------------------------------- distance */

export function shuttlesToMeters(shuttles: number): number {
  return shuttles * SHUTTLE_METERS
}

export function shuttlesToKm(shuttles: number): number {
  return shuttlesToMeters(shuttles) / 1000
}

export function metersToShuttles(meters: number): number {
  return meters / SHUTTLE_METERS
}

export function metersToMiles(meters: number): number {
  return meters / 1609.344
}

/* ----------------------------------------------------------------- display */
/* Everything below rounds. Nothing below may be fed back into scheduling.    */

/** e.g. 6.86 — the pace number a runner reads off the screen. */
export function displayIntervalSeconds(level: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(shuttleIntervalSeconds(level) * factor) / factor
}

/** e.g. "6.86" — display string, always `digits` decimals. */
export function formatIntervalSeconds(level: number, digits = 2): string {
  return shuttleIntervalSeconds(level).toFixed(digits)
}

/** e.g. "10.5 km/h". */
export function formatLevelSpeed(level: number, digits = 1): string {
  return `${getLevel(level).speedKmh.toFixed(digits)} km/h`
}

/** ms -> "M:SS" (or "H:MM:SS" past an hour). Rounds to the nearest second. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const ss = String(seconds).padStart(2, '0')
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`
  return `${minutes}:${ss}`
}

/** e.g. "480 m" / "1.24 km". */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`
  return `${(meters / 1000).toFixed(2)} km`
}

export { isValidLevel, getLevel, MIN_LEVEL, MAX_LEVEL }
