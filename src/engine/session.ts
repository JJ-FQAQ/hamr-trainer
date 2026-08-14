/**
 * session.ts — the single object the UI talks to.
 *
 * Phase 1 built a drift-free timeline. Phase 2A built an audio path that
 * survives iOS suspending the page. This file is the seam between them, and it
 * exists so that NO React component ever touches an `AudioContext`, a
 * `WakeLockSentinel` or `navigator.vibrate` directly. The UI's whole contract
 * is: call `start()` from a tap, read `getSnapshot()`, render.
 *
 * WHAT LIVES WHERE, AND WHY
 *
 *   WorkoutRunner   drives STATE   (which shuttle, which level, elapsed)
 *   cueScheduler    drives SOUND   (hands the next 25 s to the audio thread)
 *
 * Those are deliberately NOT the same path. If the beeps were fired from the
 * runner's callbacks, then every JS stall would be a missed beep, and iOS
 * stalls JS for as long as the screen is off. Instead the runner's callbacks
 * only move UI state and fire the decorative layers (voice, haptics), while the
 * beeps were handed to the audio thread up to 25 seconds earlier and are no
 * longer anyone's problem. A 20-second freeze costs zero beeps and produces a
 * burst of catch-up state updates, which is exactly the right trade.
 *
 * WHAT `start()` HAS TO DO INSIDE THE TAP
 *
 * Three things are only permitted inside a user gesture, and all three are
 * here on purpose: unlocking the AudioContext, setting the iOS audio session
 * type to `playback` (the ring-switch fix), and requesting the wake lock. This
 * is why `start()` is async and why the UI must call it from the tap handler
 * itself rather than after an await of its own.
 *
 * DEGRADATION IS THE DEFAULT, NOT THE ERROR PATH
 *
 * No audio session API, no wake lock, no vibration, no speech — the workout
 * still runs, and `supports` tells the UI which switches to hide rather than
 * offer as dead controls.
 *
 * WHERE EVERY SETTING IS CONSUMED
 *
 * A switch the user can flip that changes nothing is worse than no switch, so
 * this is the full map — if you add a field to `Settings`, it gets a line here
 * and a test that fails when the line stops being true.
 *
 *   volume                    -> audio.setVolume
 *   beepEnabled               -> audio.setEnabled (master mute)
 *   voiceCuesEnabled          -> voice engine enabled
 *   levelAnnouncementEnabled  -> phraseFor(), spoken level only, tone unaffected
 *   restWarning30Enabled      -> cueForEvent(), drops the 30 s warning cue
 *   restWarning10Enabled      -> cueForEvent(), drops the 10 s warning cue
 *   vibrationEnabled          -> haptics enabled
 *   countdownSeconds          -> compileWorkout (timeline head)
 *   halfwayCueEnabled         -> compileWorkout (midpoint events)
 *   keepScreenAwake           -> wakeLock.request / release
 *   theme                     -> useTheme() in the shell; never reaches here
 *   units, lastWorkoutId      -> NOT CONSUMED ANYWHERE. See localStorage.ts.
 */

import { compileWorkout } from './workoutScheduler'
import type { CompiledWorkout, ManualHoldPoint, ScheduledEvent, Workout } from './workoutScheduler'
import { createRealtimeClock, createWorkoutRunner } from './workoutState'
import type { Clock, RunnerNotification, RunnerStatus, WorkoutRunner } from './workoutState'
import { shuttleIntervalMs, shuttlesToMeters } from './hamrTiming'
import type { Settings } from '../storage/localStorage'
import { createAudioEngine } from '../audio/audioEngine'
import type { AudioEngine, CueKind } from '../audio/audioEngine'
import { createCueScheduler, defaultCueFor } from '../audio/cueScheduler'
import type { CueScheduler } from '../audio/cueScheduler'
import { createVoiceEngine, levelPhrase, VOICE_LINES } from '../audio/voice'
import type { VoiceEngine } from '../audio/voice'
import { createHaptics } from '../audio/haptics'
import type { HapticPattern, Haptics } from '../audio/haptics'
import { createWakeLockManager } from '../audio/wakeLock'
import type { WakeLockManager, WakeLockState } from '../audio/wakeLock'
import { detectSupport } from '../audio/support'
import type { FeatureSupport } from '../audio/support'

export type { WakeLockManager, WakeLockState } from '../audio/wakeLock'
export { createWakeLockManager } from '../audio/wakeLock'
export type { FeatureSupport } from '../audio/support'
export type { CueKind } from '../audio/audioEngine'

/* ------------------------------------------------------------------ status */

/**
 * UI-facing status. Narrower than `RunnerStatus` on purpose: the screen cares
 * about `countdown` and `resting` (different layouts) but has no use for the
 * runner's `stopped`, which is just idle with history.
 */
export type SessionStatus =
  | 'idle'
  | 'countdown'
  | 'running'
  | 'resting'
  | 'holding'
  | 'paused'
  | 'complete'

export interface SessionSnapshot {
  status: SessionStatus
  /** The raw runner status, for anything the narrowed one hides. */
  runnerStatus: RunnerStatus
  workoutId: string
  workoutName: string

  /** Level being run right now, or the first level before the workout starts. */
  level: number | null
  /** Level after the current rest / step, when there is one. */
  nextLevel: number | null
  /** Highest level reached this session. */
  highestLevel: number

  /** 1-indexed shuttle within the current step. */
  shuttleInStep: number
  /** How many shuttles this step contains in total. */
  shuttlesInStepTotal: number
  /** 1-indexed shuttle within the current unbroken block of this level. */
  shuttleInLevel: number
  /** Shuttles completed across the whole workout. */
  globalShuttle: number
  totalShuttles: number

  stepIndex: number
  totalSteps: number
  roundIndex: number
  roundCount: number
  /** "Round 2/4", or "" for a workout with no rests. */
  roundLabel: string

  /** ms to the next shuttle beep. Null when none remain. */
  msUntilNextBeep: number | null
  /** 0 -> 1 across the current shuttle interval. Feeds the progress ring. */
  beepProgress: number
  /** Unrounded interval of the level being run. Never round this back in. */
  intervalMs: number | null

  /** Wall time since t0, EXCLUDING pauses and self-paced holds. */
  elapsedMs: number
  totalDurationMs: number
  progress: number

  /** Whole seconds left in the current rest, or null when not resting. */
  restSecondsRemaining: number | null
  restRemainingMs: number | null

  /** Distance covered so far. */
  totalMeters: number

  /** The self-paced step being held on, when status is `holding`. */
  manualHold: ManualHoldPoint | null
  /** "3" / "2" / "1" / "GO" while counting down, else null. */
  countdownLabel: string | null

  /** Raw AudioContext state — includes the iOS-only `'interrupted'`. */
  audioState: string
  audioUnlocked: boolean
  /** Whether `audioSession.type = 'playback'` actually took. */
  audioSessionApplied: boolean
  wakeLock: WakeLockState
}

/* ----------------------------------------------------------------- session */

export interface WorkoutSessionOverrides {
  clock?: Clock
  audio?: AudioEngine
  voice?: VoiceEngine
  haptics?: Haptics
  wakeLock?: WakeLockManager
  support?: FeatureSupport
  /** Pump interval for the cue scheduler. Default 1000 ms. */
  tickMs?: number
  /** Cue lookahead horizon. Default 25000 ms. */
  lookaheadMs?: number
  setInterval?: (callback: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
  /** Subscribe to page visibility. Injected so tests need no DOM. */
  onVisibilityChange?: (callback: () => void) => () => void
  isVisible?: () => boolean
}

export interface WorkoutSession {
  /** MUST be called from a user gesture: unlocks audio + requests wake lock. */
  start(): Promise<void>
  pause(): void
  resume(): void
  stop(): void
  /** Leave a self-paced (`manual`) step — the Turn Technique "Next" button. */
  advanceManual(): void
  subscribe(callback: (snapshot: SessionSnapshot) => void): () => void
  getSnapshot(): SessionSnapshot
  /** Shuttle beep, level-change beep, countdown tick, in sequence. */
  testSound(): Promise<void>
  supports: {
    audioSession: boolean
    wakeLock: boolean
    vibrate: boolean
    speech: boolean
  }
  /** Live settings changes (volume slider, cue toggles) without a restart. */
  updateSettings(patch: Partial<Settings>): void
  /** The compiled timeline, for a UI that wants to draw the whole workout. */
  readonly compiled: CompiledWorkout
  dispose(): void
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function defaultVisibilitySubscribe(callback: () => void): () => void {
  const doc = (globalThis as {
    document?: {
      addEventListener?: (t: string, cb: () => void) => void
      removeEventListener?: (t: string, cb: () => void) => void
    }
  }).document
  if (!doc?.addEventListener || !doc.removeEventListener) return () => undefined
  doc.addEventListener('visibilitychange', callback)
  return () => doc.removeEventListener?.('visibilitychange', callback)
}

function documentIsVisible(): boolean {
  const doc = (globalThis as { document?: { visibilityState?: string } }).document
  return doc?.visibilityState ? doc.visibilityState === 'visible' : true
}

/** Haptic pattern for an event, or null for events that get no buzz. */
function hapticFor(event: ScheduledEvent): HapticPattern | null {
  switch (event.kind) {
    case 'shuttle':
      return 'shuttle'
    case 'levelChange':
      return 'levelChange'
    case 'countdown':
      return event.meta?.isGo === true ? 'go' : 'countdown'
    case 'restStart':
      return 'restStart'
    case 'restEnd':
      return 'go'
    case 'complete':
      return 'workoutComplete'
    default:
      return null
  }
}

/**
 * Short phrase for an event, or null for the many events that stay silent.
 *
 * `levelAnnouncement` gates the SPOKEN level only. The level-change TONE is
 * queued by the cue scheduler on a different path entirely and is not affected
 * — someone who turns the voice off still has to be told the pace changed.
 */
function phraseFor(
  event: ScheduledEvent,
  options: { levelAnnouncement: boolean },
): string | null {
  switch (event.kind) {
    case 'levelChange': {
      if (!options.levelAnnouncement) return null
      const to = (event.meta?.toLevel ?? event.level) as number | undefined
      return typeof to === 'number' ? levelPhrase(to) : null
    }
    case 'restStart':
      return VOICE_LINES.rest
    case 'restEnd':
      return VOICE_LINES.go
    case 'countdown':
      return event.meta?.isGo === true ? VOICE_LINES.go : null
    case 'complete':
      return VOICE_LINES.complete
    default:
      // Shuttles stay silent: a phrase every 6.9 s would talk over the beep it
      // is supposed to accompany, and the beep is the thing that matters.
      return null
  }
}

export function createWorkoutSession(
  workout: Workout,
  settings: Settings,
  overrides: WorkoutSessionOverrides = {},
): WorkoutSession {
  let current: Settings = { ...settings }

  const compiled = compileWorkout(workout, {
    countdownSeconds: current.countdownSeconds,
    // Compile-time, so this one alone cannot be changed mid-workout: the
    // timeline it would have to add events to is already running.
    halfwayCue: current.halfwayCueEnabled,
  })
  const supports = overrides.support ?? detectSupport()

  const clock = overrides.clock ?? createRealtimeClock()
  const ownsAudio = !overrides.audio
  const audio =
    overrides.audio ??
    createAudioEngine({
      volume: current.volume,
      enabled: current.beepEnabled,
      support: supports,
    })
  const ownsVoice = !overrides.voice
  const voice =
    overrides.voice ?? createVoiceEngine({ enabled: current.voiceCuesEnabled })
  const haptics = overrides.haptics ?? createHaptics({ enabled: current.vibrationEnabled })
  const ownsWakeLock = !overrides.wakeLock
  const wakeLock = overrides.wakeLock ?? createWakeLockManager()

  // Apply the settings to whatever we ended up with, rather than only to the
  // engines constructed above. An INJECTED engine used to keep its own idea of
  // volume / mute / voice / vibration, so `beepEnabled: false` silently played
  // sound on any path that supplied its own audio engine. Settings are the
  // authority; where the object came from is not the settings' business.
  audio.setVolume(current.volume)
  audio.setEnabled(current.beepEnabled)
  voice.setEnabled(current.voiceCuesEnabled)
  haptics.setEnabled(current.vibrationEnabled)

  const runner: WorkoutRunner = createWorkoutRunner({ compiled, clock })

  /**
   * The rest-warning gate.
   *
   * A `restWarning` event carries the seconds it is announcing, so switching one
   * off is a matter of returning null for that mark and letting every other mark
   * through untouched. Two rules are deliberate:
   *
   *   - Only 30 and 10 are gateable. The 5-4-3-2-1 run-in and the GO that ends
   *     the rest are how you know when to be back on the line, so they are not
   *     anyone's to turn off.
   *   - `current` is read HERE, at map time, not captured at construction, so a
   *     toggle applies to everything not yet handed to the audio thread. Cues
   *     inside the ~25 s lookahead were queued under the old answer and will
   *     still sound; that is the cost of the lookahead, not a bug.
   */
  function cueForEvent(
    event: ScheduledEvent,
    index: number,
    events: readonly ScheduledEvent[],
  ): CueKind | null {
    if (event.kind === 'restWarning') {
      const seconds = event.meta?.secondsRemaining
      if (seconds === 30 && !current.restWarning30Enabled) return null
      if (seconds === 10 && !current.restWarning10Enabled) return null
    }
    return defaultCueFor(event, index, events)
  }

  const scheduler: CueScheduler = createCueScheduler({
    events: compiled.events,
    audio,
    cueFor: cueForEvent,
    now: () => clock.now(),
    elapsedMs: () => runner.elapsedMs(),
    tickMs: overrides.tickMs,
    lookaheadMs: overrides.lookaheadMs,
    setInterval: overrides.setInterval,
    clearInterval: overrides.clearInterval,
  })

  /* --------------------------------------------------------- derived data */

  const totalSteps = workout.steps.length
  const roundCount = workout.steps.filter((s) => s.type === 'rest').length + 1
  const stepShuttleTotals = workout.steps.map((step) =>
    step.type === 'shuttles' || step.type === 'manual' ? step.count : 0,
  )
  const firstShuttleStep = workout.steps.find((s) => s.type === 'shuttles')
  const fallbackIntervalMs =
    firstShuttleStep && firstShuttleStep.type === 'shuttles'
      ? shuttleIntervalMs(firstShuttleStep.level)
      : null

  /** Level of the first shuttle step strictly after `fromStepIndex`. */
  function levelAfter(fromStepIndex: number): number | null {
    for (let i = fromStepIndex + 1; i < workout.steps.length; i += 1) {
      const step = workout.steps[i]
      if (step.type === 'shuttles') return step.level
    }
    return null
  }

  /* ------------------------------------------------------------- our state */

  let highestLevel = 0
  let countdownLabel: string | null = null
  let disposed = false
  const subscribers = new Set<(snapshot: SessionSnapshot) => void>()

  function notify(): void {
    if (subscribers.size === 0) return
    const snapshot = buildSnapshot()
    for (const subscriber of [...subscribers]) {
      try {
        subscriber(snapshot)
      } catch {
        // A subscriber that throws must not take the workout down with it.
      }
    }
  }

  function buildSnapshot(): SessionSnapshot {
    const raw = runner.getSnapshot()

    let status: SessionStatus
    switch (raw.status) {
      case 'running':
        if (raw.elapsedMs < compiled.startOffsetMs) status = 'countdown'
        else if (raw.isResting) status = 'resting'
        else status = 'running'
        break
      case 'paused':
        status = 'paused'
        break
      case 'holding':
        status = 'holding'
        break
      case 'complete':
        status = 'complete'
        break
      default:
        status = 'idle'
        break
    }

    const intervalMs = raw.currentIntervalMs ?? fallbackIntervalMs
    const untilBeep = raw.msUntilNextBeep
    const beepProgress =
      intervalMs && intervalMs > 0 && untilBeep !== null
        ? clamp(1 - untilBeep / intervalMs, 0, 1)
        : 0

    const level = raw.level ?? (firstShuttleStep?.type === 'shuttles' ? firstShuttleStep.level : null)

    return {
      status,
      runnerStatus: raw.status,
      workoutId: compiled.workoutId,
      workoutName: compiled.workoutName,

      level: level ?? null,
      nextLevel: levelAfter(raw.stepIndex),
      highestLevel,

      shuttleInStep: raw.shuttleInStep ?? 0,
      shuttlesInStepTotal: stepShuttleTotals[raw.stepIndex] ?? 0,
      shuttleInLevel: raw.shuttleInLevel ?? 0,
      globalShuttle: raw.globalShuttle,
      totalShuttles: raw.totalShuttles,

      stepIndex: raw.stepIndex,
      totalSteps,
      roundIndex: raw.roundIndex,
      roundCount,
      roundLabel: roundCount > 1 ? `Round ${Math.min(raw.roundIndex + 1, roundCount)}/${roundCount}` : '',

      msUntilNextBeep: untilBeep,
      beepProgress,
      intervalMs: intervalMs ?? null,

      elapsedMs: raw.elapsedMs,
      totalDurationMs: raw.totalDurationMs,
      progress: raw.progress,

      restSecondsRemaining:
        raw.restRemainingMs === null ? null : Math.ceil(raw.restRemainingMs / 1000),
      restRemainingMs: raw.restRemainingMs,

      totalMeters: shuttlesToMeters(raw.globalShuttle),

      manualHold: raw.activeHold,
      countdownLabel: status === 'countdown' ? countdownLabel : null,

      audioState: audio.state(),
      audioUnlocked: audio.isUnlocked(),
      audioSessionApplied: audio.audioSessionApplied(),
      wakeLock: wakeLock.getState(),
    }
  }

  /* ------------------------------------------------------ runner listener */

  /**
   * A wake that lands more than half an interval late means the moment has
   * passed. The beep for it was already dropped by the cue scheduler; the
   * decorative layers have to make the same call, or the phone talks and buzzes
   * about turns the runner made 20 seconds ago while catching up from a stall.
   */
  function tooLateToDecorate(notification: RunnerNotification): boolean {
    if (notification.type !== 'event') return false
    const interval = notification.snapshot.currentIntervalMs ?? fallbackIntervalMs ?? 1000
    return notification.latenessMs > Math.max(250, interval / 2)
  }

  const unsubscribeRunner = runner.addListener((notification) => {
    if (notification.type === 'event') {
      const event = notification.event

      if (event.kind === 'countdown') {
        const label = event.meta?.label
        countdownLabel = typeof label === 'string' ? label : null
      }
      if (event.kind === 'shuttle' || event.kind === 'levelChange') {
        if (typeof event.level === 'number' && event.level > highestLevel) {
          highestLevel = event.level
        }
      }
      if (event.kind === 'complete') {
        scheduler.stop()
        void wakeLock.release()
      }

      if (!tooLateToDecorate(notification)) {
        // Both layers are optional and both are wrapped: the engine documents
        // that a throwing listener propagates, and a dead speech synth is not
        // allowed to stop a workout.
        try {
          const pattern = hapticFor(event)
          if (pattern) haptics.pulse(pattern)
        } catch {
          /* haptics are decoration */
        }
        try {
          const phrase = phraseFor(event, {
            levelAnnouncement: current.levelAnnouncementEnabled,
          })
          if (phrase) voice.speak(phrase)
        } catch {
          /* voice is decoration */
        }
      }
    } else if (notification.type === 'hold') {
      // Parked on a self-paced step: kill the queued future, it is now wrong.
      scheduler.pause()
      try {
        voice.speak(notification.hold.label)
      } catch {
        /* ignore */
      }
    } else if (notification.type === 'status') {
      if (notification.status === 'stopped') {
        scheduler.stop()
        void wakeLock.release()
      }
    }

    notify()
  })

  /* --------------------------------------------- audio + visibility repair */

  const unsubscribeAudioState = audio.onStateChange((state) => {
    if (state === 'running' && runner.getStatus() === 'running') {
      // Coming back from `interrupted` (or a plain `suspended`): both clocks
      // moved apart while we were gone. Re-anchor, and let the scheduler drop
      // every cue whose moment passed during the interruption.
      scheduler.reanchor()
    }
    notify()
  })

  const unsubscribeWakeLock = wakeLock.subscribe(() => notify())

  const visibilitySubscribe = overrides.onVisibilityChange ?? defaultVisibilitySubscribe
  const isVisible = overrides.isVisible ?? documentIsVisible
  const unsubscribeVisibility = visibilitySubscribe(() => {
    if (disposed || !isVisible()) return
    void audio.resume().then((ok) => {
      if (ok && runner.getStatus() === 'running') scheduler.reanchor()
      notify()
    })
    if (current.keepScreenAwake && runner.getStatus() === 'running') {
      // The spec releases the lock whenever the document goes inactive, so
      // coming back always means asking again.
      void wakeLock.request()
    }
  })

  /* ----------------------------------------------------------------- API */

  const session: WorkoutSession = {
    compiled,

    supports: {
      audioSession: supports.audioSession,
      wakeLock: supports.wakeLock,
      vibrate: supports.vibrate && haptics.supported,
      speech: supports.speech && voice.supported,
    },

    async start(): Promise<void> {
      // Everything that needs the gesture happens before the first await
      // returns control, and none of it is allowed to abort the workout.
      await audio.unlock()
      try {
        voice.prime()
      } catch {
        /* ignore */
      }
      if (current.keepScreenAwake) {
        void wakeLock.request()
      }

      highestLevel = 0
      countdownLabel = null
      runner.start()
      scheduler.start()
      notify()
    },

    pause(): void {
      if (!runner.pause()) return
      scheduler.pause()
      try {
        voice.cancel()
      } catch {
        /* ignore */
      }
      notify()
    },

    resume(): void {
      if (!runner.resume()) return
      scheduler.resume()
      notify()
    },

    stop(): void {
      runner.stop()
      scheduler.stop()
      try {
        voice.cancel()
      } catch {
        /* ignore */
      }
      void wakeLock.release()
      notify()
    },

    advanceManual(): void {
      if (!runner.advanceManual()) return
      // The tap defines the new zero for everything after it, so both clocks
      // have to be re-tied before the next cue is queued.
      scheduler.resume()
      notify()
    },

    subscribe(callback): () => void {
      subscribers.add(callback)
      return () => {
        subscribers.delete(callback)
      }
    },

    getSnapshot(): SessionSnapshot {
      return buildSnapshot()
    },

    async testSound(): Promise<void> {
      await audio.unlock()
      const base = audio.currentTime()
      const cues: Array<[CueKind, number]> = [
        ['shuttle', 0.12],
        ['levelChange', 0.9],
        ['countdown', 1.9],
      ]
      for (const [kind, offset] of cues) {
        audio.scheduleCue(kind, base + offset)
      }
      // Resolves once the cues are IN the audio thread's queue. They play over
      // the following ~2 s whether or not this promise is awaited.
    },

    /**
     * Everything except `halfwayCueEnabled` and `countdownSeconds` applies to a
     * running session. Those two are compiled into the timeline at construction
     * and only take effect on the next workout started.
     *
     * `levelAnnouncementEnabled`, `restWarning30Enabled` and
     * `restWarning10Enabled` need no imperative call here: `phraseFor` and
     * `cueForEvent` read `current` every time they run, so assigning it above is
     * the whole update.
     */
    updateSettings(patch: Partial<Settings>): void {
      current = { ...current, ...patch }
      if (patch.volume !== undefined) audio.setVolume(current.volume)
      if (patch.beepEnabled !== undefined) audio.setEnabled(current.beepEnabled)
      if (patch.voiceCuesEnabled !== undefined) voice.setEnabled(current.voiceCuesEnabled)
      if (patch.vibrationEnabled !== undefined) haptics.setEnabled(current.vibrationEnabled)
      if (patch.keepScreenAwake !== undefined) {
        if (current.keepScreenAwake) void wakeLock.request()
        else void wakeLock.release()
      }
      notify()
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      unsubscribeRunner()
      unsubscribeAudioState()
      unsubscribeWakeLock()
      unsubscribeVisibility()
      runner.stop()
      scheduler.dispose()
      subscribers.clear()
      try {
        voice.cancel()
      } catch {
        /* ignore */
      }
      if (ownsVoice) voice.dispose()
      if (ownsWakeLock) wakeLock.dispose()
      else void wakeLock.release()
      if (ownsAudio) audio.dispose()
    },
  }

  return session
}
