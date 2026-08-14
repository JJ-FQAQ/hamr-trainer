/**
 * workoutState.ts — the drift-free workout runtime.
 *
 * WHY THIS FILE IS SHAPED THE WAY IT IS
 *
 * The naive way to beep every 6857.14 ms is to chain timers:
 *
 *     setTimeout(() => { beep(); again() }, interval)   // <- WRONG
 *
 * That accumulates every scheduling error. A browser timer is a *minimum*
 * delay, not a promise: with the screen off, a background tab, an audio hiccup
 * or a GC pause, each callback lands 5-300 ms late, and because the next delay
 * is measured from the late callback, the errors add up. Over 24 shuttles a
 * steady 60 ms of slop becomes 1.4 s of drift, and the beep stops meaning
 * anything.
 *
 * So the runtime never measures from the previous callback. Every event has an
 * ABSOLUTE target:
 *
 *     fireTime(event) = t0 + event.atMs + accumulatedPauseMs
 *
 * On each wake it fires every event whose absolute target has already passed
 * (in order — a catastrophically late wake fires the missed beeps rather than
 * dropping them), then sleeps until the NEXT absolute target. A late callback
 * therefore shifts nothing: error is corrected on the very next wake instead of
 * being carried forward.
 *
 * The clock is `performance.now()` (monotonic — immune to NTP steps, DST and
 * the user changing the system clock mid-workout), and it is injected, so tests
 * can drive the whole engine deterministically with a fake clock that delivers
 * callbacks arbitrarily late.
 *
 * The engine knows nothing about audio or React. It emits notifications through
 * listeners; Phase 2 wires the speaker and the screen to those.
 */

import type {
  CompiledWorkout,
  ManualHoldPoint,
  ScheduledEvent,
} from './workoutScheduler'

/* ------------------------------------------------------------------- clock */

export type TimerHandle = unknown

export interface Clock {
  /** Monotonic milliseconds. Must never go backwards. */
  now(): number
  setTimer(callback: () => void, delayMs: number): TimerHandle
  clearTimer(handle: TimerHandle): void
}

/**
 * Real clock. Globals are touched lazily inside the methods, never at module
 * load, so importing this file is safe under SSR / node / vitest.
 */
export function createRealtimeClock(): Clock {
  return {
    now() {
      if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now()
      }
      return Date.now()
    },
    setTimer(callback, delayMs) {
      return setTimeout(callback, delayMs)
    },
    clearTimer(handle) {
      if (handle !== null && handle !== undefined) {
        clearTimeout(handle as ReturnType<typeof setTimeout>)
      }
    },
  }
}

/* ------------------------------------------------------------------- types */

export type RunnerStatus =
  | 'idle'
  | 'running'
  | 'paused'
  /** Parked on a self-paced (`manual`) step, waiting for the user to advance. */
  | 'holding'
  | 'complete'
  | 'stopped'

export interface WorkoutSnapshot {
  status: RunnerStatus
  workoutId: string
  workoutName: string
  /** Wall time since t0 with paused/held time removed. */
  elapsedMs: number
  totalDurationMs: number
  progress: number
  stepIndex: number
  /** 0-based; a round is closed by each rest step. */
  roundIndex: number
  level?: number
  shuttleInLevel?: number
  shuttleInStep?: number
  /** Shuttles completed so far across the whole workout. */
  globalShuttle: number
  totalShuttles: number
  /** Interval of the level currently being run, unrounded. */
  currentIntervalMs?: number
  /** ms until the next `shuttle` beep, or null if there are none left. */
  msUntilNextBeep: number | null
  /** ms until the next event of any kind, or null if the timeline is done. */
  msUntilNextEvent: number | null
  isResting: boolean
  restRemainingMs: number | null
  /** The manual step being held on, if status is 'holding'. */
  activeHold: ManualHoldPoint | null
  firedEventCount: number
  totalEventCount: number
}

export type RunnerNotification =
  | {
      type: 'event'
      event: ScheduledEvent
      /** Index into `compiled.events`. */
      eventIndex: number
      /** Absolute clock time the event was DUE (t0 + atMs + pause offset). */
      scheduledAtMs: number
      /** Absolute clock time the event actually fired. */
      firedAtMs: number
      /** firedAtMs - scheduledAtMs. Bounded by one wake's lateness, never cumulative. */
      latenessMs: number
      snapshot: WorkoutSnapshot
    }
  | { type: 'hold'; hold: ManualHoldPoint; snapshot: WorkoutSnapshot }
  | { type: 'status'; status: RunnerStatus; snapshot: WorkoutSnapshot }

export type RunnerListener = (notification: RunnerNotification) => void

export interface WorkoutRunnerOptions {
  compiled: CompiledWorkout
  /** Injected for tests. Defaults to performance.now + setTimeout. */
  clock?: Clock
  onNotify?: RunnerListener
  /**
   * Tolerance for a timer that wakes marginally EARLY (browsers routinely fire
   * up to ~1 ms early). Without it the runner would sleep another full tick.
   */
  earlyToleranceMs?: number
}

/* -------------------------------------------------------------- timeline */

type TimelineEntry =
  | { kind: 'event'; atMs: number; stepIndex: number; event: ScheduledEvent; eventIndex: number }
  | { kind: 'hold'; atMs: number; stepIndex: number; hold: ManualHoldPoint }

/**
 * Merge manual holds into the compiled event list without disturbing the
 * events' own (already correct, stably sorted) order. A hold goes before the
 * first event that is later in time, or that shares its time but belongs to a
 * later step.
 */
function buildTimeline(compiled: CompiledWorkout): TimelineEntry[] {
  const entries: TimelineEntry[] = compiled.events.map((event, eventIndex) => ({
    kind: 'event' as const,
    atMs: event.atMs,
    stepIndex: event.stepIndex,
    event,
    eventIndex,
  }))

  for (const hold of compiled.manualHolds) {
    let insertAt = entries.length
    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i]
      const laterStepAtSameTime = e.atMs === hold.atMs && e.stepIndex > hold.stepIndex
      // `complete` always sorts last, even when it shares a step index with a
      // trailing manual step (Turn Technique ends on one).
      const completeAtSameTime =
        e.atMs === hold.atMs && e.kind === 'event' && e.event.kind === 'complete'
      if (e.atMs > hold.atMs || laterStepAtSameTime || completeAtSameTime) {
        insertAt = i
        break
      }
    }
    entries.splice(insertAt, 0, {
      kind: 'hold',
      atMs: hold.atMs,
      stepIndex: hold.stepIndex,
      hold,
    })
  }
  return entries
}

/* -------------------------------------------------------------- the runner */

export class WorkoutRunner {
  readonly compiled: CompiledWorkout

  private readonly clock: Clock
  private readonly timeline: TimelineEntry[]
  /** nextShuttleFrom[i] = index of the first shuttle entry at or after i, or -1. */
  private readonly nextShuttleFrom: number[]
  private readonly earlyToleranceMs: number
  private readonly listeners = new Set<RunnerListener>()

  private status: RunnerStatus = 'idle'
  private t0 = 0
  private pauseOffsetMs = 0
  private pausedAtMs = 0
  private frozenElapsedMs = 0
  private cursor = 0
  private firedEventCount = 0

  private timerHandle: TimerHandle = null
  private activeHold: ManualHoldPoint | null = null

  private currentLevel: number | undefined
  private currentIntervalMs: number | undefined
  private shuttleInLevel: number | undefined
  private shuttleInStep: number | undefined
  /**
   * Shuttles credited by `shuttle` EVENTS. Read straight off the event's own
   * `globalShuttle`, which the compiler numbers over timed shuttles only.
   */
  private timedShuttlesDone = 0
  /**
   * Shuttles credited by COMPLETED manual holds. Counted separately because a
   * `manual` step emits no events at all, so nothing would ever move the timed
   * counter — a Turn Technique run would finish reporting 0 shuttles and 0
   * metres against a `totalShuttles` of 12.
   *
   * Kept as a second counter rather than folded into the timed one: the
   * compiler's `event.globalShuttle` is an absolute number, not an increment,
   * so in a mixed workout (manual step, then shuttles) assigning it would
   * REGRESS the total — 2 manual shuttles, then the first timed shuttle
   * arrives carrying `globalShuttle: 1`. Summing two independent counters is
   * the only version that survives interleaving.
   */
  private manualShuttlesDone = 0
  private stepIndex = 0
  private roundIndex = 0
  private resting = false

  constructor(options: WorkoutRunnerOptions) {
    this.compiled = options.compiled
    this.clock = options.clock ?? createRealtimeClock()
    this.earlyToleranceMs = options.earlyToleranceMs ?? 1
    this.timeline = buildTimeline(options.compiled)
    if (options.onNotify) this.listeners.add(options.onNotify)

    const n = this.timeline.length
    this.nextShuttleFrom = new Array<number>(n + 1).fill(-1)
    for (let i = n - 1; i >= 0; i -= 1) {
      const e = this.timeline[i]
      this.nextShuttleFrom[i] =
        e.kind === 'event' && e.event.kind === 'shuttle' ? i : this.nextShuttleFrom[i + 1]
    }
    this.currentLevel = this.compiled.levelsTrained[0]
  }

  /* ----------------------------------------------------------- listeners */

  addListener(listener: RunnerListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  removeListener(listener: RunnerListener): void {
    this.listeners.delete(listener)
  }

  /* ------------------------------------------------------------ controls */

  /** Start (or restart) from the top. t0 is anchored to the monotonic clock. */
  start(): void {
    this.clearTimer()
    this.t0 = this.clock.now()
    this.pauseOffsetMs = 0
    this.pausedAtMs = 0
    this.frozenElapsedMs = 0
    this.cursor = 0
    this.firedEventCount = 0
    this.activeHold = null
    this.currentLevel = this.compiled.levelsTrained[0]
    this.currentIntervalMs = undefined
    this.shuttleInLevel = undefined
    this.shuttleInStep = undefined
    this.timedShuttlesDone = 0
    this.manualShuttlesDone = 0
    this.stepIndex = 0
    this.roundIndex = 0
    this.resting = false
    this.status = 'running'
    this.notifyStatus()
    this.tick()
  }

  pause(): boolean {
    if (this.status !== 'running') return false
    this.clearTimer()
    this.pausedAtMs = this.clock.now()
    this.status = 'paused'
    this.notifyStatus()
    return true
  }

  /**
   * Resume from a pause. Every remaining event shifts by EXACTLY the paused
   * duration — nothing is dropped, nothing restarts, and elapsed time excludes
   * the pause.
   */
  resume(): boolean {
    if (this.status !== 'paused') return false
    this.pauseOffsetMs += this.clock.now() - this.pausedAtMs
    this.status = 'running'
    this.notifyStatus()
    this.tick()
    return true
  }

  toggle(): void {
    if (this.status === 'running') this.pause()
    else if (this.status === 'paused') this.resume()
    else if (this.status === 'holding') this.advanceManual()
  }

  /**
   * Leave a self-paced step (the user tapped Next). Uses the same offset
   * machinery as pause/resume, so the rest of the timeline simply starts from
   * the moment of the tap.
   */
  advanceManual(): boolean {
    if (this.status !== 'holding') return false
    this.pauseOffsetMs += this.clock.now() - this.pausedAtMs
    // Credit the hold's shuttles HERE, not on entering it: leaving is the only
    // moment the work is actually done. A run stopped mid-hold therefore does
    // not get paid for the round the user never finished. Credit before the
    // status notification so the first snapshot the UI sees already counts it.
    if (this.activeHold) this.manualShuttlesDone += this.activeHold.count
    this.activeHold = null
    this.status = 'running'
    this.notifyStatus()
    this.tick()
    return true
  }

  stop(): void {
    if (this.status === 'idle' || this.status === 'stopped') return
    this.frozenElapsedMs = this.elapsedMs()
    this.clearTimer()
    this.status = 'stopped'
    this.notifyStatus()
  }

  /* ------------------------------------------------------------ the tick */

  private tick(): void {
    if (this.status !== 'running') return
    this.clearTimer()

    try {
      for (;;) {
        if (this.cursor >= this.timeline.length) {
          this.finish()
          return
        }
        const entry = this.timeline[this.cursor]
        const due = this.fireTimeOf(entry.atMs)
        const now = this.clock.now()

        // Not due yet (allowing for a timer that woke marginally early).
        if (now < due - this.earlyToleranceMs) break

        if (entry.kind === 'hold') {
          this.cursor += 1
          this.enterHold(entry.hold, due)
          return
        }

        this.cursor += 1
        this.applyEvent(entry.event)
        this.firedEventCount += 1
        this.emit({
          type: 'event',
          event: entry.event,
          eventIndex: entry.eventIndex,
          scheduledAtMs: due,
          firedAtMs: now,
          latenessMs: now - due,
          snapshot: this.getSnapshot(),
        })

        // A listener may have paused or stopped us mid-catch-up.
        if (this.status !== 'running') return
      }
    } finally {
      // Always re-arm, even if a listener threw, or the workout silently stalls.
      if (this.status === 'running') this.scheduleNextWake()
    }
  }

  private scheduleNextWake(): void {
    if (this.cursor >= this.timeline.length) {
      this.finish()
      return
    }
    const due = this.fireTimeOf(this.timeline[this.cursor].atMs)
    const delay = Math.max(0, due - this.clock.now())
    this.timerHandle = this.clock.setTimer(() => this.tick(), delay)
  }

  private fireTimeOf(atMs: number): number {
    return this.t0 + atMs + this.pauseOffsetMs
  }

  private enterHold(hold: ManualHoldPoint, dueAtMs: number): void {
    this.clearTimer()
    // Anchor the hold at its DUE time, not at `now`: the user's tap defines the
    // new zero, so any lateness getting here is absorbed by the hold too.
    this.pausedAtMs = dueAtMs
    this.activeHold = hold
    this.stepIndex = hold.stepIndex
    this.status = 'holding'
    this.emit({ type: 'hold', hold, snapshot: this.getSnapshot() })
  }

  private finish(): void {
    this.clearTimer()
    this.frozenElapsedMs = this.elapsedMs()
    this.status = 'complete'
    this.notifyStatus()
  }

  private clearTimer(): void {
    if (this.timerHandle !== null && this.timerHandle !== undefined) {
      this.clock.clearTimer(this.timerHandle)
      this.timerHandle = null
    }
  }

  private applyEvent(event: ScheduledEvent): void {
    this.stepIndex = event.stepIndex
    switch (event.kind) {
      case 'shuttle':
        this.currentLevel = event.level
        this.shuttleInLevel = event.shuttleInLevel
        this.shuttleInStep = event.shuttleInStep
        this.timedShuttlesDone = event.globalShuttle ?? this.timedShuttlesDone
        this.currentIntervalMs = event.meta?.intervalMs as number | undefined
        this.resting = false
        break
      case 'levelChange':
        this.currentLevel = event.level
        this.currentIntervalMs = event.meta?.intervalMs as number | undefined
        break
      case 'restStart':
        this.resting = true
        break
      case 'restEnd':
        this.resting = false
        this.roundIndex += 1
        break
      default:
        break
    }
  }

  /* ---------------------------------------------------------- inspection */

  /** Reference time for "now" that freezes while paused / held / finished. */
  private referenceNow(): number {
    switch (this.status) {
      case 'running':
        return this.clock.now()
      case 'paused':
      case 'holding':
        return this.pausedAtMs
      case 'complete':
      case 'stopped':
        return this.t0 + this.frozenElapsedMs + this.pauseOffsetMs
      default:
        return this.t0
    }
  }

  elapsedMs(): number {
    if (this.status === 'idle') return 0
    if (this.status === 'complete' || this.status === 'stopped') {
      return this.frozenElapsedMs
    }
    return Math.max(0, this.referenceNow() - this.t0 - this.pauseOffsetMs)
  }

  getStatus(): RunnerStatus {
    return this.status
  }

  /** ms until the next `shuttle` beep, or null when none remain. */
  msUntilNextBeep(): number | null {
    if (this.status === 'idle' || this.status === 'complete' || this.status === 'stopped') {
      return null
    }
    const idx = this.nextShuttleFrom[Math.min(this.cursor, this.timeline.length)]
    if (idx < 0) return null
    return Math.max(0, this.fireTimeOf(this.timeline[idx].atMs) - this.referenceNow())
  }

  msUntilNextEvent(): number | null {
    if (this.status === 'idle' || this.cursor >= this.timeline.length) return null
    return Math.max(0, this.fireTimeOf(this.timeline[this.cursor].atMs) - this.referenceNow())
  }

  private restRemainingMs(): number | null {
    if (!this.resting) return null
    for (let i = this.cursor; i < this.timeline.length; i += 1) {
      const e = this.timeline[i]
      if (e.kind === 'event' && e.event.kind === 'restEnd') {
        return Math.max(0, this.fireTimeOf(e.atMs) - this.referenceNow())
      }
    }
    return null
  }

  getSnapshot(): WorkoutSnapshot {
    const elapsed = this.elapsedMs()
    const total = this.compiled.totalDurationMs
    return {
      status: this.status,
      workoutId: this.compiled.workoutId,
      workoutName: this.compiled.workoutName,
      elapsedMs: elapsed,
      totalDurationMs: total,
      progress: total > 0 ? Math.min(1, Math.max(0, elapsed / total)) : 0,
      stepIndex: this.stepIndex,
      roundIndex: this.roundIndex,
      level: this.currentLevel,
      shuttleInLevel: this.shuttleInLevel,
      shuttleInStep: this.shuttleInStep,
      globalShuttle: this.timedShuttlesDone + this.manualShuttlesDone,
      totalShuttles: this.compiled.totalShuttles,
      currentIntervalMs: this.currentIntervalMs,
      msUntilNextBeep: this.msUntilNextBeep(),
      msUntilNextEvent: this.msUntilNextEvent(),
      isResting: this.resting,
      restRemainingMs: this.restRemainingMs(),
      activeHold: this.activeHold,
      firedEventCount: this.firedEventCount,
      totalEventCount: this.compiled.events.length,
    }
  }

  /* ------------------------------------------------------------- emitters */

  private notifyStatus(): void {
    this.emit({ type: 'status', status: this.status, snapshot: this.getSnapshot() })
  }

  private emit(notification: RunnerNotification): void {
    for (const listener of [...this.listeners]) {
      listener(notification)
    }
  }
}

/** Convenience factory so callers don't have to import the class directly. */
export function createWorkoutRunner(options: WorkoutRunnerOptions): WorkoutRunner {
  return new WorkoutRunner(options)
}
