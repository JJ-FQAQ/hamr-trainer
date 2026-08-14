/**
 * workoutResult.ts — what a finished (or abandoned) session leaves behind.
 *
 * Built from the last snapshot the UI saw, so it works identically whether the
 * workout ran to completion, was stopped early, or was ended with "I'm done"
 * on the full simulation.
 */

import { FULL_HAMR_SIMULATION } from '../data/presets'
import type { CompiledWorkout } from '../engine/workoutScheduler'
import type { SessionSnapshot } from './sessionContract'

export interface WorkoutResult {
  workoutId: string
  workoutName: string
  durationMs: number
  totalShuttles: number
  totalMeters: number
  levelsTrained: number[]
  highestLevel: number | null
  /** Rounds actually reached, 1-based. */
  roundsReached: number
  roundCount: number
  completed: boolean
  /** Last shuttle within its level — the number that matters on a HAMR test. */
  lastShuttleInLevel: number
  /** True for the Full HAMR Simulation, which is a training record, not a score. */
  isSimulation: boolean
}

export function buildResult(
  snapshot: SessionSnapshot,
  compiled: CompiledWorkout,
  completed: boolean,
): WorkoutResult {
  const highest = snapshot.highestLevel > 0 ? snapshot.highestLevel : null
  // Only credit levels actually reached, not every level the workout planned.
  const levelsTrained = highest === null ? [] : compiled.levelsTrained.filter((l) => l <= highest)

  return {
    workoutId: snapshot.workoutId,
    workoutName: snapshot.workoutName,
    durationMs: snapshot.elapsedMs,
    totalShuttles: snapshot.globalShuttle,
    totalMeters: snapshot.totalMeters,
    levelsTrained,
    highestLevel: highest,
    roundsReached: Math.min(snapshot.roundCount, snapshot.roundIndex + 1),
    roundCount: snapshot.roundCount,
    completed,
    lastShuttleInLevel: snapshot.shuttleInLevel,
    isSimulation: snapshot.workoutId === FULL_HAMR_SIMULATION.id,
  }
}
