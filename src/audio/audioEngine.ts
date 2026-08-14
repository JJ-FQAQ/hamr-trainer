/**
 * audioEngine.ts — every sound this app makes, synthesized locally.
 *
 * WHY SYNTHESIS AND NOT MP3s
 *
 * A field tool has to work with the phone in a pocket, in airplane mode, on a
 * track with no signal, on the first run after install. Decoding a fetched file
 * introduces a network dependency, a decode latency and a failure mode. An
 * `OscillatorNode` has none of those: it is a few hundred bytes of parameters
 * and the audio thread renders it. Total asset weight for the whole cue set: 0.
 *
 * WHY THE AUDIO THREAD IS THE ONLY THING WE TRUST
 *
 * `scheduleCue(kind, atContextTime)` hands a cue to the audio thread with an
 * ABSOLUTE `AudioContext` time. Once handed over, that sound is no longer this
 * thread's problem — it fires on time even if JS is stalled by a GC pause, a
 * React render storm, or iOS suspending the page entirely. That is the whole
 * architectural bet: JS decides WHAT and WHEN far in advance, the audio thread
 * decides nothing and is never late. (The lookahead pump that exploits this
 * lives in cueScheduler.ts.)
 *
 * WHY `unlock()` EXISTS
 *
 * Every browser creates an `AudioContext` in state `suspended` until a user
 * gesture resumes it, and iOS additionally drops it into `'interrupted'` — a
 * distinct state string that is NOT in the TypeScript DOM lib — whenever the
 * user leaves the page or the screen locks. Code that only ever checks for
 * `'suspended'` silently does nothing on the iOS path, which is why every
 * check in this file tests for both.
 *
 * NODE LIFECYCLE
 *
 * A fresh `OscillatorNode` + `GainNode` pair per cue. Oscillators are one-shot
 * by spec (you cannot restart a stopped one) and they are cheap — the browser
 * garbage-collects them after `stop()` fires. We keep references only so that
 * `cancelPending()` can silence sounds that were scheduled into a future that
 * pause/stop just cancelled.
 */

import type { FeatureSupport } from './support'
import { applyPlaybackAudioSession, detectSupport } from './support'

/* ------------------------------------------------------- minimal Web Audio */
/*
 * We type against a structural subset rather than the DOM lib so that tests can
 * drive a fake context in vitest's `node` environment, and so `state` can be
 * `string` — `'interrupted'` is real on iOS but missing from `AudioContextState`.
 */

export interface AudioParamLike {
  value: number
  setValueAtTime(value: number, startTime: number): unknown
  linearRampToValueAtTime(value: number, endTime: number): unknown
  cancelScheduledValues(startTime: number): unknown
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown
  disconnect(): unknown
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: string
  readonly frequency: AudioParamLike
  start(when?: number): void
  stop(when?: number): void
  onended: (() => void) | null
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null
  start(when?: number): void
  stop(when?: number): void
}

export interface AudioContextLike {
  readonly currentTime: number
  /** `'suspended' | 'running' | 'closed' | 'interrupted'` — iOS adds the last. */
  readonly state: string
  readonly sampleRate: number
  readonly destination: AudioNodeLike
  createOscillator(): OscillatorNodeLike
  createGain(): GainNodeLike
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike
  createBufferSource(): AudioBufferSourceNodeLike
  resume(): Promise<void>
  close(): Promise<void>
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

/* ------------------------------------------------------------------- cues */

export type CueKind =
  /** Arrive at the far line. The heartbeat of the whole workout. */
  | 'shuttle'
  /** Optional midpoint tick: be at the 10 m mark. Must not grab you. */
  | 'halfway'
  /** The pace just changed. Must not be mistakable for a shuttle. */
  | 'levelChange'
  /** 3 / 2 / 1 tick. */
  | 'countdown'
  /** GO — start running (also used when a rest ends). */
  | 'go'
  | 'restStart'
  | 'restWarning'
  | 'roundComplete'
  | 'workoutComplete'

export const CUE_KINDS: readonly CueKind[] = [
  'shuttle',
  'halfway',
  'levelChange',
  'countdown',
  'go',
  'restStart',
  'restWarning',
  'roundComplete',
  'workoutComplete',
]

interface ToneSpec {
  /** Seconds after the cue's scheduled instant. */
  offset: number
  durationMs: number
  freq: number
  /** Optional glide target, for tones that sweep. */
  endFreq?: number
  type: 'sine' | 'square' | 'triangle' | 'sawtooth'
  /** 0..1, relative to master gain. */
  gain: number
}

/**
 * The cue vocabulary. These are tuned to be told apart BY EAR ALONE at 20 m,
 * over wind and breathing, by someone who is not looking at the phone — so they
 * differ on three axes at once (pitch, note COUNT, and timbre), never on volume
 * alone:
 *
 *   shuttle          1 note   1000 Hz  square    the metronome
 *   halfway          1 note    520 Hz  sine      low, soft, under the beep
 *   levelChange      2 notes  rising   square    "something changed, and it's harder"
 *   countdown         1 note    660 Hz  triangle  soft tick, obviously not a shuttle
 *   go               1 note   1320 Hz  square    highest + longest single tone
 *   restStart        2 notes  falling  sine      soft and descending: stand down
 *   restWarning      1 note   1500 Hz  sine      thin, short, easy to ignore
 *   roundComplete    2 notes  same     triangle  "block done"
 *   workoutComplete  4 notes  rising   triangle  unmistakable, only heard once
 *
 * Square waves carry harmonics, which is what survives a phone speaker outdoors;
 * sine/triangle are reserved for the cues that should NOT grab you.
 */
const CUE_VOICES: Record<CueKind, readonly ToneSpec[]> = {
  shuttle: [{ offset: 0, durationMs: 120, freq: 1000, type: 'square', gain: 0.85 }],
  // Deliberately the quietest, lowest, dullest cue in the set: it lands
  // between two shuttle beeps and must never be mistaken for one of them.
  halfway: [{ offset: 0, durationMs: 70, freq: 520, type: 'sine', gain: 0.35 }],
  levelChange: [
    { offset: 0, durationMs: 130, freq: 700, type: 'square', gain: 0.85 },
    { offset: 0.17, durationMs: 240, freq: 1100, type: 'square', gain: 0.9 },
  ],
  countdown: [{ offset: 0, durationMs: 90, freq: 660, type: 'triangle', gain: 0.6 }],
  go: [{ offset: 0, durationMs: 380, freq: 1320, type: 'square', gain: 0.95 }],
  restStart: [
    { offset: 0, durationMs: 170, freq: 880, type: 'sine', gain: 0.7 },
    { offset: 0.2, durationMs: 300, freq: 587, type: 'sine', gain: 0.7 },
  ],
  restWarning: [{ offset: 0, durationMs: 80, freq: 1500, type: 'sine', gain: 0.5 }],
  roundComplete: [
    { offset: 0, durationMs: 140, freq: 784, type: 'triangle', gain: 0.8 },
    { offset: 0.2, durationMs: 140, freq: 784, type: 'triangle', gain: 0.8 },
  ],
  workoutComplete: [
    { offset: 0, durationMs: 150, freq: 523, type: 'triangle', gain: 0.85 },
    { offset: 0.16, durationMs: 150, freq: 659, type: 'triangle', gain: 0.85 },
    { offset: 0.32, durationMs: 150, freq: 784, type: 'triangle', gain: 0.85 },
    { offset: 0.48, durationMs: 520, freq: 1046, type: 'triangle', gain: 0.9 },
  ],
}

/** How long a cue rings, in seconds, including its release tail. */
export function cueDurationSeconds(kind: CueKind): number {
  let end = 0
  for (const tone of CUE_VOICES[kind]) {
    end = Math.max(end, tone.offset + tone.durationMs / 1000)
  }
  return end
}

/* ------------------------------------------------------------------ engine */

export interface ScheduledCueHandle {
  kind: CueKind
  /** AudioContext time the cue was scheduled for. */
  atContextTime: number
  /** AudioContext time after which every node in this cue is silent. */
  endsAtContextTime: number
}

export interface AudioEngineOptions {
  /** 0..1. Master gain. */
  volume?: number
  /** Master mute without tearing anything down. */
  enabled?: boolean
  /** Inject a fake context for tests, or a custom constructor. */
  contextFactory?: () => AudioContextLike | null
  /** Inject feature flags for tests. */
  support?: FeatureSupport
  /** Attack/release ramp. 5 ms kills the click without smearing the transient. */
  rampSeconds?: number
}

export interface AudioEngine {
  /**
   * MUST be called synchronously inside a user gesture.
   * Creates the context if needed, sets the iOS audio session to `playback`,
   * resumes out of `suspended`/`interrupted`, and plays a near-silent priming
   * buffer (Safari has historically needed an actual buffer to play before it
   * considers the context truly live).
   */
  unlock(): Promise<boolean>
  isUnlocked(): boolean
  /** True when there is a live context we can schedule into right now. */
  isReady(): boolean
  /** `AudioContext.currentTime`, or 0 with no context. */
  currentTime(): number
  /** Raw state string, including the iOS-only `'interrupted'`. */
  state(): string
  /** Best-effort resume. Safe to call at any time. */
  resume(): Promise<boolean>
  /** Queue a cue at an ABSOLUTE AudioContext time. Returns null if not ready. */
  scheduleCue(kind: CueKind, atContextTime: number): ScheduledCueHandle | null
  /** Play a cue right now (test button, UI feedback). */
  playCue(kind: CueKind): ScheduledCueHandle | null
  /** Silence and drop every cue that has not finished — pause/stop path. */
  cancelPending(): void
  /** Number of cues currently queued or ringing. */
  pendingCount(): number
  setVolume(volume: number): void
  getVolume(): number
  setEnabled(enabled: boolean): void
  isEnabled(): boolean
  /** Fires on every `statechange`, including the iOS `interrupted` transitions. */
  onStateChange(listener: (state: string) => void): () => void
  readonly supports: FeatureSupport
  /** Whether the `audioSession.type = 'playback'` assignment actually stuck. */
  audioSessionApplied(): boolean
  dispose(): void
}

function defaultContextFactory(): AudioContextLike | null {
  const g = globalThis as {
    AudioContext?: new () => unknown
    webkitAudioContext?: new () => unknown
  }
  const Ctor = g.AudioContext ?? g.webkitAudioContext
  if (typeof Ctor !== 'function') return null
  try {
    return new Ctor() as AudioContextLike
  } catch {
    return null
  }
}

/** iOS reports `'interrupted'`; every other engine only ever says `'suspended'`. */
export function isBlockedState(state: string): boolean {
  return state === 'suspended' || state === 'interrupted'
}

interface LiveNode {
  osc: OscillatorNodeLike
  gain: GainNodeLike
  endsAt: number
}

export function createAudioEngine(options: AudioEngineOptions = {}): AudioEngine {
  const contextFactory = options.contextFactory ?? defaultContextFactory
  const supports = options.support ?? detectSupport()
  const ramp = options.rampSeconds ?? 0.005

  let ctx: AudioContextLike | null = null
  let master: GainNodeLike | null = null
  let volume = clamp01(options.volume ?? 0.8)
  let enabled = options.enabled ?? true
  let unlocked = false
  let sessionApplied = false
  let live: LiveNode[] = []
  const stateListeners = new Set<(state: string) => void>()
  let detachStateChange: (() => void) | null = null

  function clamp01(v: number): number {
    if (!Number.isFinite(v)) return 0
    return Math.min(1, Math.max(0, v))
  }

  function emitState(): void {
    const s = ctx ? ctx.state : 'closed'
    for (const listener of [...stateListeners]) {
      try {
        listener(s)
      } catch {
        /* a listener must never take the audio path down */
      }
    }
  }

  function ensureContext(): AudioContextLike | null {
    if (ctx) return ctx
    const created = contextFactory()
    if (!created) return null
    ctx = created
    try {
      const gain = created.createGain()
      gain.gain.value = enabled ? volume : 0
      gain.connect(created.destination)
      master = gain
    } catch {
      master = null
    }
    try {
      const handler = (): void => emitState()
      created.addEventListener('statechange', handler)
      detachStateChange = () => {
        try {
          created.removeEventListener('statechange', handler)
        } catch {
          /* ignore */
        }
      }
    } catch {
      detachStateChange = null
    }
    return ctx
  }

  /** Reap nodes that have finished ringing so `live` cannot grow unbounded. */
  function prune(now: number): void {
    if (live.length === 0) return
    live = live.filter((node) => node.endsAt > now - 0.25)
  }

  function scheduleTone(spec: ToneSpec, at: number): void {
    const context = ctx
    const out = master
    if (!context || !out) return

    const start = spec.offset > 0 ? at + spec.offset : at
    const duration = spec.durationMs / 1000
    // Never let the ramps overlap on a very short tone: they'd cancel the note.
    const attack = Math.min(ramp, duration / 3)
    const release = Math.min(ramp, duration / 3)
    const peak = clamp01(spec.gain)
    const holdEnd = Math.max(start + attack, start + duration - release)
    const endsAt = start + duration

    const osc = context.createOscillator()
    const gain = context.createGain()

    osc.type = spec.type
    osc.frequency.setValueAtTime(spec.freq, start)
    if (spec.endFreq !== undefined) {
      osc.frequency.linearRampToValueAtTime(spec.endFreq, endsAt)
    }

    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(peak, start + attack)
    gain.gain.setValueAtTime(peak, holdEnd)
    gain.gain.linearRampToValueAtTime(0, endsAt)

    osc.connect(gain)
    gain.connect(out)

    const entry: LiveNode = { osc, gain, endsAt }
    osc.onended = () => {
      const i = live.indexOf(entry)
      if (i >= 0) live.splice(i, 1)
      try {
        osc.disconnect()
        gain.disconnect()
      } catch {
        /* ignore */
      }
    }

    osc.start(start)
    // A hair past the release so the ramp completes before the node dies.
    osc.stop(endsAt + 0.02)
    live.push(entry)
  }

  function silence(node: LiveNode, now: number): void {
    try {
      const current = node.gain.gain.value
      node.gain.gain.cancelScheduledValues(now)
      // Ramp instead of snapping to zero: a hard cut on a ringing tone clicks.
      node.gain.gain.setValueAtTime(Number.isFinite(current) ? current : 0, now)
      node.gain.gain.linearRampToValueAtTime(0, now + 0.012)
    } catch {
      /* ignore */
    }
    try {
      node.osc.stop(now + 0.02)
    } catch {
      /* stopping a node the audio thread already finished throws; harmless */
    }
  }

  const engine: AudioEngine = {
    supports,

    async unlock(): Promise<boolean> {
      const context = ensureContext()
      if (!context) return false

      // Order matters: claim the playback session BEFORE the first sound, or
      // iOS has already decided this page is `ambient` and the ring switch wins.
      if (supports.audioSession) {
        sessionApplied = applyPlaybackAudioSession()
      }

      if (isBlockedState(context.state)) {
        try {
          await context.resume()
        } catch {
          /* fall through — the priming buffer below may still kick it awake */
        }
      }

      // Priming buffer: one sample of silence, played immediately. Safari has
      // historically required a buffer to actually PLAY before it treats the
      // context as unlocked; resume() alone has not always been enough.
      try {
        const buffer = context.createBuffer(1, 1, context.sampleRate || 44100)
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(context.destination)
        source.start(0)
      } catch {
        /* ignore — priming is belt-and-braces, not load-bearing */
      }

      unlocked = !isBlockedState(context.state)
      emitState()
      return unlocked
    },

    isUnlocked(): boolean {
      return unlocked && ctx !== null && !isBlockedState(ctx.state)
    },

    isReady(): boolean {
      return ctx !== null && master !== null && ctx.state === 'running'
    },

    currentTime(): number {
      return ctx ? ctx.currentTime : 0
    },

    state(): string {
      return ctx ? ctx.state : 'closed'
    },

    async resume(): Promise<boolean> {
      const context = ctx
      if (!context) return false
      if (!isBlockedState(context.state)) return true
      try {
        await context.resume()
      } catch {
        return false
      }
      const ok = !isBlockedState(context.state)
      if (ok) unlocked = true
      return ok
    },

    scheduleCue(kind: CueKind, atContextTime: number): ScheduledCueHandle | null {
      if (!enabled) return null
      const context = ctx
      if (!context || !master) return null
      if (context.state !== 'running') return null

      const now = context.currentTime
      prune(now)
      // Never schedule into the past: the audio thread clamps it to "now"
      // anyway, and clamping here keeps the returned handle honest.
      const at = Math.max(atContextTime, now)
      for (const tone of CUE_VOICES[kind]) {
        scheduleTone(tone, at)
      }
      return {
        kind,
        atContextTime: at,
        endsAtContextTime: at + cueDurationSeconds(kind) + 0.02,
      }
    },

    playCue(kind: CueKind): ScheduledCueHandle | null {
      // A hair in the future so the attack ramp is not truncated by the block
      // boundary the audio thread is already rendering.
      return engine.scheduleCue(kind, engine.currentTime() + 0.02)
    },

    cancelPending(): void {
      const context = ctx
      if (!context) {
        live = []
        return
      }
      const now = context.currentTime
      for (const node of live) silence(node, now)
      live = []
    },

    pendingCount(): number {
      if (ctx) prune(ctx.currentTime)
      return live.length
    },

    setVolume(next: number): void {
      volume = clamp01(next)
      if (master) {
        try {
          master.gain.value = enabled ? volume : 0
        } catch {
          /* ignore */
        }
      }
    },

    getVolume(): number {
      return volume
    },

    setEnabled(next: boolean): void {
      enabled = next
      if (master) {
        try {
          master.gain.value = enabled ? volume : 0
        } catch {
          /* ignore */
        }
      }
      if (!enabled) engine.cancelPending()
    },

    isEnabled(): boolean {
      return enabled
    },

    onStateChange(listener: (state: string) => void): () => void {
      stateListeners.add(listener)
      return () => {
        stateListeners.delete(listener)
      }
    },

    audioSessionApplied(): boolean {
      return sessionApplied
    },

    dispose(): void {
      engine.cancelPending()
      if (detachStateChange) {
        detachStateChange()
        detachStateChange = null
      }
      stateListeners.clear()
      const context = ctx
      ctx = null
      master = null
      unlocked = false
      if (context) {
        void context.close().catch(() => undefined)
      }
    },
  }

  return engine
}

export { detectSupport } from './support'
export type { FeatureSupport } from './support'
