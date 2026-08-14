/**
 * mockSession.ts — a stand-in for Phase 2A's `createWorkoutSession`.
 *
 * WHY THIS EXISTS: the UI and the audio engine were built in parallel, so
 * `src/engine/session.ts` did not exist while these screens were written. This
 * module implements the same contract on top of the Phase 1 runtime
 * (`compileWorkout` + `WorkoutRunner`) so the UI could be built and actually
 * rendered standalone.
 *
 * It is NOT the audio engine. The beep here is a bare oscillator, there is no
 * wake lock, no audio session category, no voice cue, no vibration. Swap it out
 * at the one binding site in `sessionFactory.ts`.
 *
 * What it IS faithful about: timing. It drives the real drift-free runner, so
 * the countdown, the beep spacing, rests, manual holds and completion all
 * behave the way they will in production.
 */

import { shuttlesToMeters } from '../engine/hamrTiming'
import { compileWorkout, summarizeWorkout } from '../engine/workoutScheduler'
import type { CompiledWorkout, Workout } from '../engine/workoutScheduler'
import { createWorkoutRunner } from '../engine/workoutState'
import type { RunnerNotification, WorkoutRunner } from '../engine/workoutState'
import { detectSupports } from './capabilities'
import type {
  SessionSettings,
  SessionSnapshot,
  SessionStatus,
  WorkoutSession,
} from './sessionContract'

/* ------------------------------------------------------- placeholder audio */

type AudioCtor = new () => AudioContext

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

/** The crudest possible beep. Phase 2A replaces this wholesale. */
function createBeeper(getVolume: () => number) {
  let ctx: AudioContext | null = null

  /**
   * ONLY `unlock()` may call this, and `unlock()` is only ever reached from a
   * click handler. Constructing an AudioContext outside a user gesture is
   * wrong on iOS (it starts suspended and stays there) and on macOS it makes
   * coreaudiod open and close the output device — an audible amp click and
   * several percent of a CPU for a stream that plays nothing.
   */
  function createInGesture(): AudioContext | null {
    if (ctx) return ctx
    const Ctor = audioCtor()
    if (!Ctor) return null
    try {
      ctx = new Ctor()
    } catch {
      ctx = null
    }
    return ctx
  }

  return {
    /** Must be called from a gesture. This is the ONLY constructor call site. */
    async unlock(): Promise<void> {
      const c = createInGesture()
      if (!c) return
      try {
        if (c.state === 'suspended') await c.resume()
      } catch {
        /* a locked context is not a reason to abort the workout */
      }
    },
    beep(freq = 880, durationMs = 120): void {
      // Never constructs. If the gesture never happened, this is a silent no-op.
      const c = ctx
      if (!c || c.state !== 'running') return
      try {
        const osc = c.createOscillator()
        const gain = c.createGain()
        osc.type = 'square'
        osc.frequency.value = freq
        const now = c.currentTime
        const vol = Math.min(1, Math.max(0, getVolume()))
        gain.gain.setValueAtTime(0.0001, now)
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), now + 0.008)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000)
        osc.connect(gain).connect(c.destination)
        osc.start(now)
        osc.stop(now + durationMs / 1000 + 0.02)
      } catch {
        /* never let a sound failure take down the timer */
      }
    },
    dispose(): void {
      try {
        void ctx?.close()
      } catch {
        /* ignore */
      }
      ctx = null
    },
  }
}

/* ------------------------------------------------------------- derived data */

/** Every moment the display "ticks": each countdown mark and each beep. */
function tickTimeline(compiled: CompiledWorkout): number[] {
  const ticks: number[] = []
  for (const e of compiled.events) {
    if (e.kind === 'countdown' || e.kind === 'shuttle') ticks.push(e.atMs)
  }
  ticks.sort((a, b) => a - b)
  return ticks
}

/** shuttleLevels[n] = level of the nth (1-indexed) global shuttle, 0 if manual. */
function shuttleLevelIndex(compiled: CompiledWorkout, totalShuttles: number): number[] {
  const levels = new Array<number>(totalShuttles + 1).fill(0)
  for (const e of compiled.events) {
    if (e.kind === 'shuttle' && e.globalShuttle && e.level) {
      levels[e.globalShuttle] = e.level
    }
  }
  return levels
}

function prefixMax(levels: number[]): number[] {
  const out = new Array<number>(levels.length).fill(0)
  let best = 0
  for (let i = 0; i < levels.length; i += 1) {
    if (levels[i] > best) best = levels[i]
    out[i] = best
  }
  return out
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/* ------------------------------------------------------------ the session */

export function createMockWorkoutSession(
  workout: Workout,
  settings: SessionSettings,
): WorkoutSession {
  const compiled = compileWorkout(workout, {
    countdownSeconds: Math.max(0, Math.round(settings.countdownSeconds)),
  })
  const summary = summarizeWorkout(workout)
  const runner: WorkoutRunner = createWorkoutRunner({ compiled })
  const beeper = createBeeper(() => settings.volume)

  const ticks = tickTimeline(compiled)
  const countdownEvents = compiled.events.filter((e) => e.kind === 'countdown')
  const shuttleLevels = shuttleLevelIndex(compiled, compiled.totalShuttles)
  const highestThrough = prefixMax(shuttleLevels)

  const subscribers = new Set<(s: SessionSnapshot) => void>()
  let disposed = false

  function tickProgress(elapsedMs: number): number {
    if (ticks.length === 0) return 0
    if (elapsedMs <= ticks[0]) return clamp01(elapsedMs / Math.max(1, ticks[0]))
    for (let i = 0; i < ticks.length - 1; i += 1) {
      if (elapsedMs < ticks[i + 1]) {
        const span = ticks[i + 1] - ticks[i]
        if (span <= 0) return 0
        return clamp01((elapsedMs - ticks[i]) / span)
      }
    }
    return 1
  }

  function countdownLabelAt(elapsedMs: number): string | null {
    if (countdownEvents.length === 0) return null
    if (elapsedMs >= compiled.startOffsetMs) return null
    let label: string | null = null
    for (const e of countdownEvents) {
      if (e.atMs <= elapsedMs) label = String(e.meta?.label ?? '')
      else break
    }
    return label
  }

  function mapStatus(elapsedMs: number): SessionStatus {
    const s = runner.getStatus()
    switch (s) {
      case 'idle':
      case 'stopped':
        return 'idle'
      case 'paused':
        return 'paused'
      case 'holding':
        return 'holding'
      case 'complete':
        return 'complete'
      case 'running': {
        if (compiled.startOffsetMs > 0 && elapsedMs < compiled.startOffsetMs) return 'countdown'
        return runner.getSnapshot().isResting ? 'resting' : 'running'
      }
      default:
        return 'idle'
    }
  }

  function stepShuttleTotal(stepIndex: number): number {
    const step = workout.steps[stepIndex]
    if (!step) return 0
    if (step.type === 'shuttles' || step.type === 'manual') return step.count
    return 0
  }

  function getSnapshot(): SessionSnapshot {
    const s = runner.getSnapshot()
    const elapsed = s.elapsedMs
    const status = mapStatus(elapsed)
    const globalShuttle = Math.min(s.globalShuttle, compiled.totalShuttles)

    return {
      status,
      workoutId: compiled.workoutId,
      workoutName: compiled.workoutName,
      level: s.level ?? null,
      shuttleInStep: s.shuttleInStep ?? 0,
      shuttlesInStepTotal: stepShuttleTotal(s.stepIndex),
      shuttleInLevel: s.shuttleInLevel ?? 0,
      globalShuttle,
      totalShuttles: compiled.totalShuttles,
      stepIndex: s.stepIndex,
      totalSteps: workout.steps.length,
      roundIndex: s.roundIndex,
      roundCount: summary.roundCount,
      msUntilNextBeep: s.msUntilNextBeep,
      beepProgress: status === 'paused' || status === 'idle' ? 0 : tickProgress(elapsed),
      elapsedMs: elapsed,
      restSecondsRemaining:
        s.restRemainingMs === null ? null : Math.max(0, Math.ceil(s.restRemainingMs / 1000)),
      totalMeters: shuttlesToMeters(globalShuttle),
      highestLevel: highestThrough[globalShuttle] ?? 0,
      manualHold: s.activeHold,
      countdownLabel: countdownLabelAt(elapsed),
    }
  }

  function publish(): void {
    if (disposed) return
    const snap = getSnapshot()
    for (const cb of subscribers) {
      try {
        cb(snap)
      } catch {
        /* a broken subscriber must not stop the workout */
      }
    }
  }

  const unlisten = runner.addListener((n: RunnerNotification) => {
    if (n.type === 'event' && settings.beepEnabled) {
      // Skip a beep we woke up far too late for rather than stacking two.
      const tooLate = n.latenessMs > 250
      if (!tooLate) {
        if (n.event.kind === 'shuttle') beeper.beep(880, 110)
        else if (n.event.kind === 'countdown') {
          beeper.beep(n.event.meta?.isGo === true ? 1320 : 660, 140)
        } else if (n.event.kind === 'restEnd') beeper.beep(1320, 200)
        else if (n.event.kind === 'complete') beeper.beep(523, 350)
      }
    }
    publish()
  })

  return {
    async start(): Promise<void> {
      await beeper.unlock()
      runner.start()
      publish()
    },
    pause(): void {
      runner.pause()
      publish()
    },
    resume(): void {
      runner.resume()
      publish()
    },
    stop(): void {
      runner.stop()
      publish()
    },
    advanceManual(): void {
      runner.advanceManual()
      publish()
    },
    subscribe(cb: (s: SessionSnapshot) => void): () => void {
      subscribers.add(cb)
      cb(getSnapshot())
      return () => {
        subscribers.delete(cb)
      }
    },
    getSnapshot,
    async testSound(): Promise<void> {
      await beeper.unlock()
      beeper.beep(880, 160)
    },
    supports: detectSupports(),
    compiled,
    dispose(): void {
      disposed = true
      subscribers.clear()
      unlisten()
      runner.stop()
      beeper.dispose()
    },
  }
}
