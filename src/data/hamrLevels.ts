/**
 * hamrLevels.ts — canonical USAF 20-meter HAMR (High Aerobic Multi-shuttle Run)
 * protocol table.
 *
 * This is the single source of truth for the protocol. Nothing else in the app
 * may hard-code a shuttle count or a speed. All timing is derived from
 * `speedKmh` (see engine/hamrTiming.ts), never stored pre-rounded.
 *
 * Mechanism: the runner covers SHUTTLE_METERS (20 m) per shuttle. At a pace of
 * `speedKmh` km/h the time to cover 20 m is
 *
 *     t = distance / speed = 0.020 km / (speedKmh km/h) hours
 *       = 0.020 / speedKmh * 3_600_000 ms
 *       = 72_000 / speedKmh ms
 *
 * so the whole protocol reduces to one constant (72000) plus this table.
 */

export interface HamrLevel {
  /** 1-indexed protocol level. */
  level: number
  /** Number of 20 m shuttles the runner must complete at this level. */
  shuttles: number
  /** Required pace in km/h for this level. */
  speedKmh: number
}

export const HAMR_LEVELS: readonly HamrLevel[] = Object.freeze([
  { level: 1, shuttles: 7, speedKmh: 8.5 },
  { level: 2, shuttles: 8, speedKmh: 9.0 },
  { level: 3, shuttles: 8, speedKmh: 9.5 },
  { level: 4, shuttles: 9, speedKmh: 10.0 },
  { level: 5, shuttles: 9, speedKmh: 10.5 },
  { level: 6, shuttles: 10, speedKmh: 11.0 },
  { level: 7, shuttles: 10, speedKmh: 11.5 },
  { level: 8, shuttles: 11, speedKmh: 12.0 },
  { level: 9, shuttles: 11, speedKmh: 12.5 },
  { level: 10, shuttles: 11, speedKmh: 13.0 },
  { level: 11, shuttles: 12, speedKmh: 13.5 },
  { level: 12, shuttles: 12, speedKmh: 14.0 },
  { level: 13, shuttles: 13, speedKmh: 14.5 },
  { level: 14, shuttles: 13, speedKmh: 15.0 },
  { level: 15, shuttles: 14, speedKmh: 15.5 },
  { level: 16, shuttles: 14, speedKmh: 16.0 },
  { level: 17, shuttles: 14, speedKmh: 16.5 },
  { level: 18, shuttles: 15, speedKmh: 17.0 },
  { level: 19, shuttles: 15, speedKmh: 17.5 },
  { level: 20, shuttles: 16, speedKmh: 18.0 },
  { level: 21, shuttles: 17, speedKmh: 18.5 },
].map(Object.freeze) as HamrLevel[])

export const MIN_LEVEL = 1
export const MAX_LEVEL = HAMR_LEVELS.length

/** Total shuttles in a full protocol run from Level 1 through Level 21 (249). */
export const TOTAL_HAMR_SHUTTLES: number = HAMR_LEVELS.reduce(
  (sum, l) => sum + l.shuttles,
  0,
)

export function isValidLevel(level: number): boolean {
  return Number.isInteger(level) && level >= MIN_LEVEL && level <= MAX_LEVEL
}

/** Throws on an out-of-range level — callers should validate user input first. */
export function getLevel(level: number): HamrLevel {
  if (!isValidLevel(level)) {
    throw new RangeError(
      `HAMR level ${level} is out of range (${MIN_LEVEL}-${MAX_LEVEL})`,
    )
  }
  return HAMR_LEVELS[level - MIN_LEVEL]
}

export function levelSpeedKmh(level: number): number {
  return getLevel(level).speedKmh
}

export function levelShuttleCount(level: number): number {
  return getLevel(level).shuttles
}
