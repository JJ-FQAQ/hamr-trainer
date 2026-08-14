/**
 * presets.ts — the six built-in workouts, as plain data.
 *
 * These are `Workout` objects and nothing more: same shape a user-authored
 * workout has, same shape that goes through localStorage and JSON export. A
 * built-in is only distinguished by `builtIn: true` (the UI blocks editing it,
 * and "duplicate" is how you make it yours).
 */

import { HAMR_LEVELS } from './hamrLevels'
import type { Workout, WorkoutStep } from '../engine/workoutScheduler'
import { manualStep, restSeconds, shuttlesStep } from '../engine/workoutScheduler'

const s = shuttlesStep
const rest = restSeconds

/**
 * 1. The flagship. Level 5 is where Jin's HAMR currently lives and Level 6 is
 *    the next gate; the bridge feeds progressively more L6 into an L5 base
 *    (6+2, 5+3, 4+4) so total volume stays at 24 shuttles while the share run
 *    at the harder pace climbs from 25% to 50%.
 */
export const L5_L6_BRIDGE: Workout = {
  id: 'builtin.l5-l6-bridge',
  name: 'L5 → L6 Bridge',
  description:
    'Three rounds that shift volume from Level 5 to Level 6 (6+2, 5+3, 4+4). 24 shuttles, 480 m, 2:00 rest between rounds.',
  builtIn: true,
  steps: [
    s(5, 6),
    s(6, 2),
    rest(120),
    s(5, 5),
    s(6, 3),
    rest(120),
    s(5, 4),
    s(6, 4),
  ],
}

/** 2. Hold the current pace, three times, to make L5 feel routine. */
export const LEVEL_5_REPEATS: Workout = {
  id: 'builtin.level-5-repeats',
  name: 'Level 5 Repeats',
  description: '3 rounds of 8 shuttles at Level 5, 2:00 rest between. 24 shuttles, 480 m.',
  builtIn: true,
  steps: [s(5, 8), rest(120), s(5, 8), rest(120), s(5, 8)],
}

/** 3. Short, sharp exposure to the next pace so the turn rhythm stops feeling alien. */
export const LEVEL_6_EXPOSURE: Workout = {
  id: 'builtin.level-6-exposure',
  name: 'Level 6 Exposure',
  description: '4 rounds of 4 shuttles at Level 6, 1:30 rest between. 16 shuttles, 320 m.',
  builtIn: true,
  steps: [s(6, 4), rest(90), s(6, 4), rest(90), s(6, 4), rest(90), s(6, 4)],
}

/** 4. Ladder up through three paces, rest, repeat as many rounds as hold up. */
export const PROGRESSIVE_HAMR: Workout = {
  id: 'builtin.progressive-hamr',
  name: 'Progressive HAMR',
  description:
    'Ladder 4 shuttles each at Level 4, 5, then 6, then 2:00 rest. Repeatable — run it again for another round.',
  builtIn: true,
  steps: [s(4, 4), s(5, 4), s(6, 4), rest(120)],
}

/** 5. Pure technique. No HAMR clock: the turn is the point, not the pace. */
export const TURN_TECHNIQUE: Workout = {
  id: 'builtin.turn-technique',
  name: 'Turn Technique',
  description:
    '6 self-paced rounds of 20 m out, 20 m back. Plant, pivot, drive out. 30s rest between. Tap Next when you finish a round.',
  builtIn: true,
  steps: [
    manualStep('20m out, 20m back', 2),
    rest(30),
    manualStep('20m out, 20m back', 2),
    rest(30),
    manualStep('20m out, 20m back', 2),
    rest(30),
    manualStep('20m out, 20m back', 2),
    rest(30),
    manualStep('20m out, 20m back', 2),
    rest(30),
    manualStep('20m out, 20m back', 2),
  ],
}

/**
 * 6. The real test: Level 1 straight through Level 21, no rest. Generated from
 *    the protocol table so it can never drift out of sync with it.
 */
function fullSimulationSteps(): WorkoutStep[] {
  return HAMR_LEVELS.map((l) => shuttlesStep(l.level, l.shuttles))
}

export const FULL_HAMR_SIMULATION: Workout = {
  id: 'builtin.full-hamr-simulation',
  name: 'Full HAMR Simulation',
  description:
    'The official protocol run continuously from Level 1 to Level 21. 249 shuttles, 4980 m. Stop when you miss two beeps.',
  builtIn: true,
  steps: fullSimulationSteps(),
}

export const BUILT_IN_WORKOUTS: readonly Workout[] = [
  L5_L6_BRIDGE,
  LEVEL_5_REPEATS,
  LEVEL_6_EXPOSURE,
  PROGRESSIVE_HAMR,
  TURN_TECHNIQUE,
  FULL_HAMR_SIMULATION,
]

export function getBuiltInWorkout(id: string): Workout | undefined {
  return BUILT_IN_WORKOUTS.find((w) => w.id === id)
}

export function isBuiltInWorkoutId(id: string): boolean {
  return BUILT_IN_WORKOUTS.some((w) => w.id === id)
}

/** Deep copy so a caller can mutate a preset (e.g. "duplicate and edit") safely. */
export function cloneWorkout(workout: Workout): Workout {
  return JSON.parse(JSON.stringify(workout)) as Workout
}
