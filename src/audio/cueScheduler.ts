/**
 * cueScheduler.ts — the lookahead pump. This is where the app actually wins.
 *
 * THE PROBLEM
 *
 * iOS does not throttle a backgrounded page, it SUSPENDS it. Screen off, app
 * switcher, an incoming call — JS stops executing entirely, for seconds or
 * minutes. Any design where a `setTimeout` callback is what makes a sound go
 * off is therefore broken on the one device this app is built for: the beeps
 * stop the moment the screen does.
 *
 * THE FIX
 *
 * Web Audio is rendered on a separate, real-time audio thread. A node scheduled
 * with an absolute `AudioContext` time fires at that time whether or not the
 * main thread is alive to see it. So we never ask JS to "play a beep now" — we
 * ask it, well in advance, to hand the next N beeps to the audio thread, and
 * then it is free to be as stalled as iOS wants.
 *
 * WHY 25 SECONDS AND NOT THE TUTORIAL'S 100 ms
 *
 * The canonical "A Tale of Two Clocks" metronome uses a ~100 ms lookahead on a
 * 25 ms tick. That number is not a law of nature — it is the cost of being able
 * to change the tempo LIVE and have it apply within 100 ms. Our cadence is
 * fixed the moment the workout compiles: every beep time for the whole session
 * is already known. We have nothing to gain from a short horizon and everything
 * to lose, so the horizon is ~25 s refreshed on a ~1 s tick. A 25-second JS
 * stall costs exactly zero beeps. The only cost is that a pause has to cancel
 * up to 25 s of already-queued sound, which is what `cancelPending()` is for.
 *
 * THE TWO CLOCKS
 *
 * `WorkoutRunner` lives in `performance.now()` ms. Web Audio lives in
 * `AudioContext.currentTime` seconds. They are different clocks with different
 * origins that can drift apart, and `currentTime` FREEZES while the context is
 * suspended or interrupted. So we never convert between them repeatedly — we
 * capture both at one instant (the anchor) and derive everything from that:
 *
 *     perfT0 = perfNow - elapsedMs          // perf-domain time of workout t0
 *     ctxT0  = ctxNow  - elapsedMs / 1000   // ctx-domain  time of workout t0
 *     audioTimeOf(atMs) = ctxT0 + atMs / 1000
 *
 * Note `elapsedMs` comes from the runner and already EXCLUDES paused and held
 * time, so pause/resume and manual holds fall out of the arithmetic for free.
 *
 * Re-anchoring is mandatory after anything that decouples the two clocks:
 * pause/resume, a manual hold, and — the important one — an iOS interruption,
 * where `currentTime` stood still while wall time did not.
 */

import type { ScheduledEvent } from '../engine/workoutScheduler'
import type { CueKind } from './audioEngine'

/** The slice of the audio engine this pump needs. Lets tests use a fake sink. */
export interface CueSink {
  currentTime(): number
  state(): string
  isReady(): boolean
  scheduleCue(kind: CueKind, atContextTime: number): unknown
  cancelPending(): void
}

export interface CueAnchor {
  /** Performance-domain ms corresponding to workout offset 0. */
  perfT0: number
  /** AudioContext-domain seconds corresponding to workout offset 0. */
  ctxT0: number
  /** The instant the anchor was taken, for diagnostics. */
  takenAtPerfMs: number
  takenAtCtxTime: number
  elapsedAtAnchorMs: number
}

export type CueMapper = (
  event: ScheduledEvent,
  index: number,
  events: readonly ScheduledEvent[],
) => CueKind | null

export interface CueSchedulerOptions {
  /** The compiled timeline. Must be sorted ascending by `atMs`. */
  events: readonly ScheduledEvent[]
  audio: CueSink
  /** Monotonic ms — the SAME clock the runner uses. */
  now: () => number
  /** Runner elapsed ms, pause-excluded. */
  elapsedMs: () => number
  /** Default 25000. How far ahead cues are handed to the audio thread. */
  lookaheadMs?: number
  /** Default 1000. How often the pump refills the horizon. */
  tickMs?: number
  /**
   * Default 150. A cue whose moment passed by more than this is DROPPED, not
   * replayed — a shuttle beep that arrives 4 s late does not mean "turn now",
   * it means "you missed a turn", and firing it would actively mislead.
   */
  pastToleranceMs?: number
  cueFor?: CueMapper
  setInterval?: (callback: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
  /** Test/diagnostic hook, called for every cue actually handed to the sink. */
  onScheduled?: (info: ScheduledCueRecord) => void
}

export interface ScheduledCueRecord {
  eventIndex: number
  kind: CueKind
  atMs: number
  atContextTime: number
}

export interface CueScheduler {
  /** Anchor at the current elapsed position and start pumping. */
  start(): void
  /** Stop pumping and silence everything already queued. */
  stop(): void
  /** Pause: cancel the queued future, remember nothing about it. */
  pause(): void
  /** Resume: re-anchor against the corrected position, refill the horizon. */
  resume(): void
  /**
   * Re-derive both clock origins and rewind the cursor to the first cue that
   * has NOT yet happened. This is the iOS-recovery entry point.
   */
  reanchor(): void
  /** One refill pass. Called by the tick, exposed so tests can drive it. */
  pump(): void
  getAnchor(): CueAnchor | null
  /** Workout-offset ms -> AudioContext time. Null with no anchor. */
  audioTimeForOffset(atMs: number): number | null
  /** performance.now() ms -> AudioContext time. Null with no anchor. */
  perfToAudioTime(perfMs: number): number | null
  /** Indices (into `events`) handed to the sink, in order, since construction. */
  scheduledRecords(): readonly ScheduledCueRecord[]
  /** Index of the next event the pump will consider. */
  cursor(): number
  /** Cues skipped because their moment had already passed. */
  droppedCount(): number
  isRunning(): boolean
  dispose(): void
}

/**
 * Default event -> cue mapping.
 *
 * `restEnd` gets the GO tone rather than a cue of its own: the end of a rest and
 * the end of a countdown mean the identical thing to someone standing on the
 * line, and inventing a second "start running" sound would only add something
 * new to learn.
 *
 * `restStart` splits: when a rest closes a block of work it is a round boundary
 * (`roundComplete`), and only a rest that does not — a leading rest, or one
 * after a self-paced block — gets the plain `restStart` tone.
 */
export const defaultCueFor: CueMapper = (event, index, events) => {
  switch (event.kind) {
    case 'countdown':
      return event.meta?.isGo === true ? 'go' : 'countdown'
    case 'shuttle':
      return 'shuttle'
    case 'halfway':
      return 'halfway'
    case 'levelChange':
      return 'levelChange'
    case 'restStart': {
      for (let i = index - 1; i >= 0; i -= 1) {
        if (events[i].kind === 'shuttle') return 'roundComplete'
      }
      return 'restStart'
    }
    case 'restWarning':
      return 'restWarning'
    case 'restEnd':
      return 'go'
    case 'complete':
      return 'workoutComplete'
    default:
      return null
  }
}

export const DEFAULT_LOOKAHEAD_MS = 25_000
export const DEFAULT_TICK_MS = 1_000
export const DEFAULT_PAST_TOLERANCE_MS = 150

export function createCueScheduler(options: CueSchedulerOptions): CueScheduler {
  const events = options.events
  const audio = options.audio
  const now = options.now
  const elapsedMs = options.elapsedMs
  const lookaheadMs = options.lookaheadMs ?? DEFAULT_LOOKAHEAD_MS
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS
  const pastToleranceMs = options.pastToleranceMs ?? DEFAULT_PAST_TOLERANCE_MS
  const cueFor = options.cueFor ?? defaultCueFor
  const setTick =
    options.setInterval ?? ((cb: () => void, ms: number) => setInterval(cb, ms))
  const clearTick =
    options.clearInterval ??
    ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>))

  let anchor: CueAnchor | null = null
  let index = 0
  let dropped = 0
  let running = false
  let tickHandle: unknown = null
  const records: ScheduledCueRecord[] = []

  /** First event index strictly after `thresholdMs`. Binary search. */
  function firstIndexAfter(thresholdMs: number): number {
    let lo = 0
    let hi = events.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (events[mid].atMs > thresholdMs) hi = mid
      else lo = mid + 1
    }
    return lo
  }

  /**
   * `grace` matters exactly once: at START, the countdown tick sitting at
   * atMs === 0 must be kept even though a fraction of a millisecond of elapsed
   * time has already gone by, whereas every RE-anchor must DISCARD the event
   * that just fired at the current position rather than sound it a second time.
   */
  function takeAnchor(grace: boolean): void {
    if (!audio.isReady()) {
      // No live context: leave the anchor null so the pump is a no-op rather
      // than silently binding to a frozen `currentTime`.
      anchor = null
      return
    }
    const perfNow = now()
    const ctxNow = audio.currentTime()
    const elapsed = elapsedMs()
    anchor = {
      perfT0: perfNow - elapsed,
      ctxT0: ctxNow - elapsed / 1000,
      takenAtPerfMs: perfNow,
      takenAtCtxTime: ctxNow,
      elapsedAtAnchorMs: elapsed,
    }
    index = firstIndexAfter(grace ? elapsed - pastToleranceMs : elapsed)
  }

  function pumpOnce(): void {
    if (!running) return
    if (!anchor) {
      // The context may have come back since the last attempt (iOS resume).
      takeAnchor(false)
      if (!anchor) return
    }
    if (!audio.isReady()) return

    const horizonOffsetMs = now() - anchor.perfT0 + lookaheadMs
    const ctxNow = audio.currentTime()

    while (index < events.length) {
      const event = events[index]
      if (event.atMs > horizonOffsetMs) break
      const eventIndex = index
      index += 1

      const kind = cueFor(event, eventIndex, events)
      if (!kind) continue

      const at = anchor.ctxT0 + event.atMs / 1000
      if (at < ctxNow - pastToleranceMs / 1000) {
        // Its moment is gone. Dropping it is the correct behaviour, not a bug:
        // replaying a missed beep tells the runner to turn at the wrong time.
        dropped += 1
        continue
      }

      const atContextTime = Math.max(at, ctxNow)
      audio.scheduleCue(kind, atContextTime)
      const record: ScheduledCueRecord = {
        eventIndex,
        kind,
        atMs: event.atMs,
        atContextTime,
      }
      records.push(record)
      options.onScheduled?.(record)
    }
  }

  function startTick(): void {
    if (tickHandle !== null) return
    tickHandle = setTick(() => pumpOnce(), tickMs)
  }

  function stopTick(): void {
    if (tickHandle === null) return
    clearTick(tickHandle)
    tickHandle = null
  }

  return {
    start(): void {
      running = true
      // Inclusive: the very first countdown tick lives at offset 0 and elapsed
      // is 0, so an exclusive bound would swallow it.
      takeAnchor(true)
      pumpOnce()
      startTick()
    },

    stop(): void {
      running = false
      stopTick()
      audio.cancelPending()
      anchor = null
    },

    pause(): void {
      running = false
      stopTick()
      // Up to 25 s of future beeps are already in the audio thread's hands and
      // will fire straight through a pause unless they are actively killed.
      audio.cancelPending()
    },

    resume(): void {
      running = true
      audio.cancelPending()
      takeAnchor(false)
      pumpOnce()
      startTick()
    },

    reanchor(): void {
      audio.cancelPending()
      takeAnchor(false)
      if (running) pumpOnce()
    },

    pump(): void {
      pumpOnce()
    },

    getAnchor(): CueAnchor | null {
      return anchor
    },

    audioTimeForOffset(atMs: number): number | null {
      return anchor ? anchor.ctxT0 + atMs / 1000 : null
    },

    perfToAudioTime(perfMs: number): number | null {
      return anchor ? anchor.ctxT0 + (perfMs - anchor.perfT0) / 1000 : null
    },

    scheduledRecords(): readonly ScheduledCueRecord[] {
      return records
    },

    cursor(): number {
      return index
    },

    droppedCount(): number {
      return dropped
    },

    isRunning(): boolean {
      return running
    },

    dispose(): void {
      running = false
      stopTick()
      audio.cancelPending()
      anchor = null
    },
  }
}
