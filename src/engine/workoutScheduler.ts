/**
 * workoutScheduler.ts — the workout data model and its pure compiler.
 *
 * A Workout is plain serializable JSON (it round-trips through localStorage and
 * through export/import untouched). It is deliberately a FLAT LIST OF STEPS,
 * not "rounds x reps": the flagship L5->L6 Bridge has a different shape in every
 * round (6+2, then 5+3, then 4+4), so any model that assumes identical rounds
 * cannot express it. Rounds are a rendering concept derived from where the rest
 * steps fall, never a storage concept.
 *
 * `compileWorkout` turns that step list into a flat, fully-resolved timeline of
 * events with ABSOLUTE offsets from t0 (workout start = first countdown beep).
 * Absolute offsets are what makes the runtime drift-free: every fire time is
 * computed from t0 once, so a late callback can never push later events back.
 *
 * Everything in this file is pure. No clock, no timer, no storage, no DOM.
 */

import { shuttleIntervalMs, shuttlesToMeters } from './hamrTiming'

/* ------------------------------------------------------------- data model */

export type WorkoutStep =
  | { type: 'shuttles'; level: number; count: number }
  | { type: 'rest'; durationMs: number }
  /** Self-paced block. No HAMR clock — the user taps Next to advance. */
  | { type: 'manual'; label: string; count: number }

export interface Workout {
  id: string
  name: string
  description?: string
  steps: WorkoutStep[]
  builtIn: boolean
}

export type ScheduledEventKind =
  | 'countdown'
  | 'shuttle'
  /** Midpoint between two shuttle beeps. Only emitted when asked for. */
  | 'halfway'
  | 'levelChange'
  | 'restStart'
  | 'restWarning'
  | 'restEnd'
  | 'complete'

export interface ScheduledEvent {
  /** Absolute offset from t0 in ms. Never relative to the previous event. */
  atMs: number
  kind: ScheduledEventKind
  level?: number
  /** 1-indexed shuttle within the current contiguous block of this level. */
  shuttleInLevel?: number
  /** 1-indexed shuttle within this step. */
  shuttleInStep?: number
  /** 1-indexed cumulative shuttle across the whole workout. */
  globalShuttle?: number
  stepIndex: number
  meta?: Record<string, unknown>
}

/** A self-paced block the runtime holds on until the user advances. */
export interface ManualHoldPoint {
  stepIndex: number
  atMs: number
  label: string
  count: number
}

export interface CompiledWorkout {
  workoutId: string
  workoutName: string
  events: ScheduledEvent[]
  /** Offset of the "GO" moment — the first shuttle fires one interval later. */
  startOffsetMs: number
  /** Offset of the `complete` event. Excludes time spent in manual holds. */
  totalDurationMs: number
  totalShuttles: number
  totalMeters: number
  levelsTrained: number[]
  manualHolds: ManualHoldPoint[]
}

export interface CompileOptions {
  /** Number of countdown ticks before GO. 3 -> "3","2","1","GO". 0 disables. */
  countdownSeconds?: number
  /** Spacing of the countdown ticks. */
  countdownIntervalMs?: number
  /** Seconds-remaining marks announced during a rest step. */
  restWarningSeconds?: number[]
  /**
   * Emit a `halfway` event at the midpoint of every shuttle interval — the
   * instant the runner should be level with the 10 m mark. Off by default:
   * it doubles the event count in a shuttles step, and a cue between beeps is
   * a distraction for anyone who does not want it.
   */
  halfwayCue?: boolean
}

export const DEFAULT_COUNTDOWN_SECONDS = 3
export const DEFAULT_COUNTDOWN_INTERVAL_MS = 1000
export const DEFAULT_REST_WARNING_SECONDS: readonly number[] = [30, 10, 5, 4, 3, 2, 1]

/* ------------------------------------------------------------- constructors */

export function shuttlesStep(level: number, count: number): WorkoutStep {
  return { type: 'shuttles', level, count }
}

export function restStep(durationMs: number): WorkoutStep {
  return { type: 'rest', durationMs }
}

export function restSeconds(seconds: number): WorkoutStep {
  return { type: 'rest', durationMs: seconds * 1000 }
}

export function manualStep(label: string, count: number): WorkoutStep {
  return { type: 'manual', label, count }
}

/* ----------------------------------------------------------------- summary */

export interface WorkoutSummary {
  /** Timed HAMR shuttles + self-paced shuttles. */
  totalShuttles: number
  timedShuttles: number
  manualShuttles: number
  totalMeters: number
  totalRestMs: number
  /** Sorted ascending, no duplicates. */
  levelsTrained: number[]
  /** Timed work + rest, excluding self-paced holds (unknowable up front). */
  estimatedDurationMs: number
  /** Rest steps + 1, i.e. how many work blocks the rests split the workout into. */
  roundCount: number
}

/** Cheap totals without building the full event list. Pure. */
export function summarizeWorkout(workout: Workout): WorkoutSummary {
  let timedShuttles = 0
  let manualShuttles = 0
  let totalRestMs = 0
  let workMs = 0
  let restCount = 0
  const levels = new Set<number>()

  for (const step of workout.steps) {
    if (step.type === 'shuttles') {
      timedShuttles += step.count
      levels.add(step.level)
      workMs += step.count * shuttleIntervalMs(step.level)
    } else if (step.type === 'rest') {
      totalRestMs += step.durationMs
      restCount += 1
    } else {
      manualShuttles += step.count
    }
  }

  const totalShuttles = timedShuttles + manualShuttles
  return {
    totalShuttles,
    timedShuttles,
    manualShuttles,
    totalMeters: shuttlesToMeters(totalShuttles),
    totalRestMs,
    levelsTrained: [...levels].sort((a, b) => a - b),
    estimatedDurationMs: workMs + totalRestMs,
    roundCount: restCount + 1,
  }
}

/* ---------------------------------------------------------------- compiler */

/**
 * Compile a Workout into an absolute-offset timeline.
 *
 * Rules encoded here:
 *  - A `shuttles` step of level L and count N emits N `shuttle` events spaced
 *    exactly `shuttleIntervalMs(L)` apart. The beep marks the moment the runner
 *    must ARRIVE at the far line, so the first shuttle of a step fires ONE FULL
 *    INTERVAL after the step begins — never at the step boundary itself.
 *  - With `halfwayCue`, each shuttle also gets a `halfway` event half an
 *    interval before its beep. It carries no `globalShuttle` — it is a pacing
 *    tick, never a completed shuttle.
 *  - `levelChange` fires at a step boundary only when the level actually differs
 *    from the previous shuttle step. The first shuttle step of a workout does
 *    not get one (nothing changed yet).
 *  - A `rest` step emits `restStart`, a `restWarning` at each configured
 *    seconds-remaining mark that fits inside the rest, and `restEnd`.
 *  - A `manual` step consumes zero timeline time and emits no timed events; it
 *    is recorded in `manualHolds` so the runtime can hold there until the user
 *    taps Next. (Its real duration is unknowable at compile time, which is the
 *    whole point of a self-paced block.)
 *  - The 3-2-1-GO countdown occupies the head of the timeline, so t0 is the
 *    first countdown tick and the running clock starts at `startOffsetMs`.
 */
export function compileWorkout(
  workout: Workout,
  options: CompileOptions = {},
): CompiledWorkout {
  const countdownSeconds = options.countdownSeconds ?? DEFAULT_COUNTDOWN_SECONDS
  const countdownIntervalMs =
    options.countdownIntervalMs ?? DEFAULT_COUNTDOWN_INTERVAL_MS
  const restWarningSeconds = options.restWarningSeconds ?? [
    ...DEFAULT_REST_WARNING_SECONDS,
  ]
  const halfwayCue = options.halfwayCue ?? false

  const events: ScheduledEvent[] = []
  const manualHolds: ManualHoldPoint[] = []
  const levels = new Set<number>()

  // --- countdown: "3", "2", "1", then "GO" at startOffsetMs -----------------
  let cursor = 0
  if (countdownSeconds > 0) {
    for (let i = countdownSeconds; i >= 1; i -= 1) {
      events.push({
        atMs: cursor,
        kind: 'countdown',
        stepIndex: 0,
        meta: { label: String(i), secondsRemaining: i },
      })
      cursor += countdownIntervalMs
    }
    events.push({
      atMs: cursor,
      kind: 'countdown',
      stepIndex: 0,
      meta: { label: 'GO', secondsRemaining: 0, isGo: true },
    })
  }
  const startOffsetMs = cursor

  // --- body ----------------------------------------------------------------
  let globalShuttle = 0
  let lastLevel: number | undefined
  let shuttleInLevel = 0
  let timedShuttles = 0
  let manualShuttles = 0

  workout.steps.forEach((step, stepIndex) => {
    if (step.type === 'shuttles') {
      const interval = shuttleIntervalMs(step.level)
      levels.add(step.level)

      if (lastLevel !== undefined && lastLevel !== step.level) {
        events.push({
          atMs: cursor,
          kind: 'levelChange',
          level: step.level,
          stepIndex,
          meta: {
            fromLevel: lastLevel,
            toLevel: step.level,
            intervalMs: interval,
          },
        })
        shuttleInLevel = 0
      }
      lastLevel = step.level

      for (let i = 1; i <= step.count; i += 1) {
        globalShuttle += 1
        timedShuttles += 1
        shuttleInLevel += 1
        if (halfwayCue) {
          // Half an interval BEFORE this shuttle's beep. Carries no
          // `globalShuttle`: it is a pacing tick, not a completed shuttle, and
          // nothing downstream may credit distance for it.
          events.push({
            atMs: cursor + (i - 0.5) * interval,
            kind: 'halfway',
            level: step.level,
            shuttleInStep: i,
            stepIndex,
            meta: { intervalMs: interval },
          })
        }
        events.push({
          // Absolute: cursor + i*interval, NOT previous + interval. Rounding
          // error cannot accumulate across a step this way.
          atMs: cursor + i * interval,
          kind: 'shuttle',
          level: step.level,
          shuttleInLevel,
          shuttleInStep: i,
          globalShuttle,
          stepIndex,
          meta: { intervalMs: interval, shuttlesInStep: step.count },
        })
      }
      cursor += step.count * interval
      return
    }

    if (step.type === 'rest') {
      const duration = Math.max(0, step.durationMs)
      events.push({
        atMs: cursor,
        kind: 'restStart',
        stepIndex,
        meta: { durationMs: duration, nextLevel: nextShuttleLevel(workout, stepIndex) },
      })
      for (const secs of restWarningSeconds) {
        const remainingMs = secs * 1000
        if (remainingMs > duration) continue // skip warnings that don't fit
        events.push({
          atMs: cursor + (duration - remainingMs),
          kind: 'restWarning',
          stepIndex,
          meta: { secondsRemaining: secs },
        })
      }
      events.push({
        atMs: cursor + duration,
        kind: 'restEnd',
        stepIndex,
        meta: { durationMs: duration },
      })
      cursor += duration
      return
    }

    // manual: zero timeline time, no timed events, held by the runtime.
    manualShuttles += step.count
    manualHolds.push({
      stepIndex,
      atMs: cursor,
      label: step.label,
      count: step.count,
    })
  })

  events.push({
    atMs: cursor,
    kind: 'complete',
    stepIndex: Math.max(0, workout.steps.length - 1),
    meta: { totalShuttles: timedShuttles + manualShuttles },
  })

  // Array#sort is stable (ES2019+), so events pushed at an identical offset
  // keep their emission order: restStart before a 30s warning on a 30s rest,
  // levelChange before the first shuttle of the new level.
  events.sort((a, b) => a.atMs - b.atMs)

  const totalShuttles = timedShuttles + manualShuttles
  return {
    workoutId: workout.id,
    workoutName: workout.name,
    events,
    startOffsetMs,
    totalDurationMs: cursor,
    totalShuttles,
    totalMeters: shuttlesToMeters(totalShuttles),
    levelsTrained: [...levels].sort((a, b) => a - b),
    manualHolds,
  }
}

/** Thin wrapper for callers that only want the flat event list. */
export function compileWorkoutEvents(
  workout: Workout,
  options: CompileOptions = {},
): ScheduledEvent[] {
  return compileWorkout(workout, options).events
}

/** Level of the first shuttle step at or after `fromStepIndex`, if any. */
export function nextShuttleLevel(
  workout: Workout,
  fromStepIndex: number,
): number | undefined {
  for (let i = fromStepIndex + 1; i < workout.steps.length; i += 1) {
    const step = workout.steps[i]
    if (step.type === 'shuttles') return step.level
  }
  return undefined
}

/**
 * Round index (0-based) of each step: how many rest steps precede it. Rests
 * belong to the round they close.
 */
export function stepRoundIndices(workout: Workout): number[] {
  let round = 0
  return workout.steps.map((step) => {
    const current = round
    if (step.type === 'rest') round += 1
    return current
  })
}

/* ------------------------------------------------------------- validation */

export interface ValidationIssue {
  stepIndex: number
  message: string
}

/** Structural validation for user-authored workouts. Pure, never throws. */
export function validateWorkout(workout: Workout): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!workout.name || !workout.name.trim()) {
    issues.push({ stepIndex: -1, message: 'Workout needs a name' })
  }
  if (!Array.isArray(workout.steps) || workout.steps.length === 0) {
    issues.push({ stepIndex: -1, message: 'Workout needs at least one step' })
    return issues
  }
  workout.steps.forEach((step, i) => {
    if (step.type === 'shuttles') {
      if (!Number.isInteger(step.level) || step.level < 1 || step.level > 21) {
        issues.push({ stepIndex: i, message: `Level ${step.level} is not 1-21` })
      }
      if (!Number.isInteger(step.count) || step.count < 1) {
        issues.push({ stepIndex: i, message: 'Shuttle count must be 1 or more' })
      }
    } else if (step.type === 'rest') {
      if (!Number.isFinite(step.durationMs) || step.durationMs < 0) {
        issues.push({ stepIndex: i, message: 'Rest duration must be 0 or more' })
      }
    } else if (step.type === 'manual') {
      if (!Number.isInteger(step.count) || step.count < 1) {
        issues.push({ stepIndex: i, message: 'Manual count must be 1 or more' })
      }
    } else {
      issues.push({ stepIndex: i, message: 'Unknown step type' })
    }
  })
  return issues
}

export function isValidWorkout(workout: Workout): boolean {
  return validateWorkout(workout).length === 0
}
