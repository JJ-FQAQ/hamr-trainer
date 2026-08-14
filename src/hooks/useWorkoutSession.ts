/**
 * useWorkoutSession.ts — the React side of a running workout.
 *
 * Two rules shape this file:
 *
 * 1. `start()` and `testSound()` must run SYNCHRONOUSLY inside the click
 *    handler. iOS only unlocks audio (and grants a wake lock) from the task a
 *    user gesture started — an effect that fires after setState is a different
 *    task and is too late. So the session is created imperatively in the
 *    handler, not declaratively in an effect.
 * 2. React state updates only on real state changes (the session pushes them).
 *    Per-frame values are read straight off `getSnapshot()` by the components
 *    that draw them. Nothing here polls.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Workout } from '../engine/workoutScheduler'
import { detectSupports } from './capabilities'
import { createWorkoutSession } from './sessionFactory'
import type {
  SessionSettings,
  SessionSnapshot,
  SessionSupports,
  WorkoutSession,
} from './sessionContract'

export interface UseWorkoutSession {
  /** The session that is running, or null when nothing is live. */
  session: WorkoutSession | null
  workout: Workout | null
  snapshot: SessionSnapshot | null
  supports: SessionSupports
  /** Call from a click handler. Creates the session and starts it in-gesture. */
  start: (workout: Workout) => void
  pause: () => void
  resume: () => void
  stop: () => void
  advanceManual: () => void
  /** Call from a click handler. Unlocks audio and plays one beep. */
  testSound: (workout: Workout) => void
  /** Tear the session down and clear the live screen. */
  end: () => void
}

export function useWorkoutSession(settings: SessionSettings): UseWorkoutSession {
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const primedRef = useRef<WorkoutSession | null>(null)
  const [session, setSession] = useState<WorkoutSession | null>(null)
  const [workout, setWorkout] = useState<Workout | null>(null)
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null)
  const [supports, setSupports] = useState<SessionSupports>(() => detectSupports())

  // Subscribe for real state changes only. Per-frame values bypass React.
  useEffect(() => {
    if (!session) return
    setSnapshot(session.getSnapshot())
    return session.subscribe((s) => setSnapshot(s))
  }, [session])

  useEffect(() => {
    return () => {
      primedRef.current?.dispose()
      primedRef.current = null
    }
  }, [])

  const end = useCallback(() => {
    setSession((current) => {
      current?.dispose()
      return null
    })
    setWorkout(null)
    setSnapshot(null)
  }, [])

  const start = useCallback((next: Workout) => {
    // Drop any session primed by Test Sound; this one owns the run.
    primedRef.current?.dispose()
    primedRef.current = null

    const created = createWorkoutSession(next, settingsRef.current)
    setSupports(created.supports)
    setWorkout(next)
    setSnapshot(created.getSnapshot())
    setSession((current) => {
      current?.dispose()
      return created
    })
    // Synchronous call inside the gesture. Do not await anything before it.
    void created.start()
  }, [])

  const testSound = useCallback((forWorkout: Workout) => {
    const existing = primedRef.current
    if (existing) {
      void existing.testSound()
      return
    }
    const created = createWorkoutSession(forWorkout, settingsRef.current)
    primedRef.current = created
    setSupports(created.supports)
    void created.testSound()
  }, [])

  const pause = useCallback(() => session?.pause(), [session])
  const resume = useCallback(() => session?.resume(), [session])
  const stop = useCallback(() => session?.stop(), [session])
  const advanceManual = useCallback(() => session?.advanceManual(), [session])

  return {
    session,
    workout,
    snapshot,
    supports,
    start,
    pause,
    resume,
    stop,
    advanceManual,
    testSound,
    end,
  }
}
