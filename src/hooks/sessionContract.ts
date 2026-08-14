/**
 * sessionContract.ts — the UI's view of the workout session.
 *
 * Phase 2A owns `src/engine/session.ts` and its `createWorkoutSession`. That
 * file does not exist while the UI is being built, so this module declares the
 * shape the UI codes against, and `sessionFactory.ts` is the single place that
 * binds a concrete implementation to it.
 *
 * Nothing in here imports the audio engine. Types only.
 */

import type { CompiledWorkout, ManualHoldPoint, Workout } from '../engine/workoutScheduler'
import type { Settings } from '../storage/localStorage'

export type SessionStatus =
  | 'idle'
  | 'countdown'
  | 'running'
  | 'resting'
  | 'holding'
  | 'paused'
  | 'complete'

/** What the device can actually do. Read it; never assume. */
export interface SessionSupports {
  /** Web Audio is available and can be unlocked from a gesture. */
  audioSession: boolean
  /** navigator.wakeLock.request('screen') exists. */
  wakeLock: boolean
  /** navigator.vibrate exists AND does something (never true on iOS Safari). */
  vibrate: boolean
  /** speechSynthesis exists. */
  speech: boolean
}

/**
 * The stored `Settings` plus three UI toggles Phase 1's storage schema does not
 * carry yet. They are persisted separately (see `useUiPrefs`) and merged in
 * here so the session receives one object. `extends Settings` means this is
 * still assignable to a `createWorkoutSession(workout, settings: Settings)`
 * signature if 2A's is narrower.
 */
export interface SessionSettings extends Settings {
  levelAnnouncementEnabled: boolean
  restWarning30Enabled: boolean
  restWarning10Enabled: boolean
}

export interface SessionSnapshot {
  status: SessionStatus
  workoutId: string
  workoutName: string

  /** HAMR level currently being run, or null during rest / manual / countdown. */
  level: number | null
  /** 1-indexed shuttle within the current step. 0 before the first one. */
  shuttleInStep: number
  /** How many shuttles the current step holds. */
  shuttlesInStepTotal: number
  /** 1-indexed shuttle within the current contiguous run of this level. */
  shuttleInLevel: number
  /** Shuttles completed across the whole workout. */
  globalShuttle: number
  totalShuttles: number

  stepIndex: number
  totalSteps: number
  /** 0-based. A rest step closes a round. */
  roundIndex: number
  roundCount: number

  msUntilNextBeep: number | null
  /** 0 -> 1 across the gap between beeps. Resets to 0 at each beep. */
  beepProgress: number
  /** Wall time since t0 with paused / held time removed. */
  elapsedMs: number
  /** Whole seconds left in the current rest, or null when not resting. */
  restSecondsRemaining: number | null

  /** Distance covered so far, in metres. */
  totalMeters: number
  /** Highest level reached so far. 0 before the first shuttle. */
  highestLevel: number

  /** The self-paced step being held on, when status is 'holding'. */
  manualHold: ManualHoldPoint | null
  /** '3' | '2' | '1' | 'GO' during the countdown, else null. */
  countdownLabel: string | null
}

export interface WorkoutSession {
  /** MUST be called synchronously from a user gesture (iOS audio + wake lock). */
  start(): Promise<void>
  pause(): void
  resume(): void
  stop(): void
  /** Leave a `manual` step (Turn Technique). */
  advanceManual(): void
  subscribe(cb: (s: SessionSnapshot) => void): () => void
  getSnapshot(): SessionSnapshot
  testSound(): Promise<void>
  supports: SessionSupports
  /** The compiled timeline. `levelsTrained` for the history entry comes off it. */
  readonly compiled: CompiledWorkout
  dispose(): void
}

export type CreateWorkoutSession = (
  workout: Workout,
  settings: SessionSettings,
) => WorkoutSession
