/**
 * fakeAudio.ts — a deterministic AudioContext for the audio tests.
 *
 * Not a test file (vitest only collects `*.test.ts`).
 *
 * The important behaviour it reproduces, and the reason a hand-written fake
 * beats a mocking library here: `currentTime` ONLY ADVANCES WHILE THE CONTEXT
 * IS RUNNING. That single property is what makes an iOS interruption
 * pathological — wall time keeps moving while the audio clock stands still, so
 * any mapping between the two that was captured before the interruption is
 * wrong afterwards. A fake whose clock always ticks would let a broken
 * scheduler pass.
 *
 * It is driven by the same `FakeClock` the engine tests use, so one
 * `clock.advance()` moves both domains coherently.
 */

import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioEngine,
  AudioNodeLike,
  AudioParamLike,
  CueKind,
  GainNodeLike,
  OscillatorNodeLike,
  ScheduledCueHandle,
} from '../audio/audioEngine'
import { cueDurationSeconds } from '../audio/audioEngine'
import { NO_SUPPORT } from '../audio/support'
import type { SpeechSynthesisLike, SpeechUtteranceLike, VoiceScope } from '../audio/voice'

export interface ParamEvent {
  type: 'set' | 'linear' | 'cancel'
  value: number
  time: number
}

export class FakeAudioParam implements AudioParamLike {
  value = 0
  readonly events: ParamEvent[] = []

  setValueAtTime(value: number, startTime: number): this {
    this.value = value
    this.events.push({ type: 'set', value, time: startTime })
    return this
  }

  linearRampToValueAtTime(value: number, endTime: number): this {
    this.events.push({ type: 'linear', value, time: endTime })
    return this
  }

  cancelScheduledValues(startTime: number): this {
    this.events.push({ type: 'cancel', value: this.value, time: startTime })
    return this
  }
}

export class FakeAudioNode implements AudioNodeLike {
  readonly outputs: AudioNodeLike[] = []
  disconnected = false

  connect(destination: AudioNodeLike): this {
    this.outputs.push(destination)
    return this
  }

  disconnect(): void {
    this.disconnected = true
  }
}

export class FakeOscillator extends FakeAudioNode implements OscillatorNodeLike {
  type = 'sine'
  readonly frequency = new FakeAudioParam()
  onended: (() => void) | null = null
  startedAt: number | null = null
  stoppedAt: number | null = null

  start(when = 0): void {
    this.startedAt = when
  }

  stop(when = 0): void {
    // A real node throws if you stop one the audio thread already finished;
    // the engine wraps every stop() for exactly that reason. Here we just
    // record the earliest stop, which is what cancellation should produce.
    this.stoppedAt = this.stoppedAt === null ? when : Math.min(this.stoppedAt, when)
  }

  /** Peak gain the engine ramped to, for assertions about relative loudness. */
  get scheduledFrequency(): number {
    const first = this.frequency.events.find((e) => e.type === 'set')
    return first ? first.value : 0
  }
}

export class FakeGain extends FakeAudioNode implements GainNodeLike {
  readonly gain = new FakeAudioParam()
}

export class FakeAudioBuffer implements AudioBufferLike {
  readonly channels: number
  readonly length: number
  readonly sampleRate: number

  constructor(channels: number, length: number, sampleRate: number) {
    this.channels = channels
    this.length = length
    this.sampleRate = sampleRate
  }

  getChannelData(): Float32Array {
    return new Float32Array(this.length)
  }
}

export class FakeBufferSource extends FakeAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null
  startedAt: number | null = null

  start(when = 0): void {
    this.startedAt = when
  }

  stop(): void {
    /* no-op */
  }
}

export interface FakeClockLike {
  now(): number
}

export class FakeAudioContext implements AudioContextLike {
  state = 'suspended'
  readonly sampleRate = 48_000
  readonly destination = new FakeAudioNode()

  readonly oscillators: FakeOscillator[] = []
  readonly gains: FakeGain[] = []
  readonly bufferSources: FakeBufferSource[] = []
  resumeCalls = 0
  closeCalls = 0
  /** Set to make `resume()` fail, the way a locked-down UA can. */
  resumeFails = false

  private ctxSeconds: number
  private lastSyncMs: number
  private readonly clock: FakeClockLike
  private readonly listeners = new Map<string, Set<() => void>>()

  constructor(clock: FakeClockLike, startCtxTime = 0) {
    this.clock = clock
    this.ctxSeconds = startCtxTime
    this.lastSyncMs = clock.now()
  }

  /** Advance the audio clock to match wall time — but only while running. */
  private sync(): void {
    const nowMs = this.clock.now()
    if (this.state === 'running') {
      this.ctxSeconds += (nowMs - this.lastSyncMs) / 1000
    }
    this.lastSyncMs = nowMs
  }

  get currentTime(): number {
    this.sync()
    return this.ctxSeconds
  }

  /** Drive a state transition, including the iOS-only `'interrupted'`. */
  setState(next: string): void {
    this.sync()
    this.state = next
    for (const listener of [...(this.listeners.get('statechange') ?? [])]) {
      listener()
    }
  }

  createOscillator(): OscillatorNodeLike {
    const osc = new FakeOscillator()
    this.oscillators.push(osc)
    return osc
  }

  createGain(): GainNodeLike {
    const gain = new FakeGain()
    this.gains.push(gain)
    return gain
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike {
    return new FakeAudioBuffer(channels, length, sampleRate)
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const source = new FakeBufferSource()
    this.bufferSources.push(source)
    return source
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1
    if (this.resumeFails) throw new Error('resume refused')
    this.setState('running')
  }

  async close(): Promise<void> {
    this.closeCalls += 1
    this.setState('closed')
  }

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set<() => void>()
    set.add(listener)
    this.listeners.set(type, set)
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener)
  }
}

/* ------------------------------------------------- recording audio engine */

export interface RecordedCue {
  kind: CueKind
  /** AudioContext-domain time the cue was handed over for. */
  at: number
}

/**
 * An `AudioEngine` that writes down what it was asked to play instead of
 * playing it. No `AudioContext` is constructed and nothing can make a sound.
 *
 * It exists so a test can compare the CUE SET a session produces with a setting
 * on against the set it produces with the same setting off. Asserting on
 * oscillator frequencies would work too, but it tests the tone table rather than
 * the decision, and the decision is the thing that keeps breaking.
 *
 * It mirrors the real engine on the two behaviours the session depends on:
 * `scheduleCue` refuses while muted (`enabled === false`) or before unlock, and
 * `isReady()` is false until unlocked — which is what stops the cue scheduler
 * from anchoring to a dead clock.
 */
export class RecordingAudio implements AudioEngine {
  readonly cues: RecordedCue[] = []
  readonly supports = NO_SUPPORT

  private readonly clock: FakeClockLike
  private readonly startMs: number
  private readonly listeners = new Set<(state: string) => void>()
  private unlocked = false
  private enabled: boolean
  private volume: number

  constructor(clock: FakeClockLike, options: { enabled?: boolean; volume?: number } = {}) {
    this.clock = clock
    this.startMs = clock.now()
    this.enabled = options.enabled ?? true
    this.volume = options.volume ?? 1
  }

  /** Every cue kind handed over, in order. */
  kinds(): CueKind[] {
    return this.cues.map((cue) => cue.kind)
  }

  countOf(kind: CueKind): number {
    return this.cues.reduce((n, cue) => (cue.kind === kind ? n + 1 : n), 0)
  }

  async unlock(): Promise<boolean> {
    this.unlocked = true
    this.emit()
    return true
  }

  isUnlocked(): boolean {
    return this.unlocked
  }

  isReady(): boolean {
    return this.unlocked
  }

  currentTime(): number {
    return (this.clock.now() - this.startMs) / 1000
  }

  state(): string {
    return this.unlocked ? 'running' : 'suspended'
  }

  async resume(): Promise<boolean> {
    this.unlocked = true
    this.emit()
    return true
  }

  scheduleCue(kind: CueKind, atContextTime: number): ScheduledCueHandle | null {
    if (!this.enabled || !this.unlocked) return null
    const at = Math.max(atContextTime, this.currentTime())
    this.cues.push({ kind, at })
    return { kind, atContextTime: at, endsAtContextTime: at + cueDurationSeconds(kind) }
  }

  playCue(kind: CueKind): ScheduledCueHandle | null {
    return this.scheduleCue(kind, this.currentTime())
  }

  cancelPending(): void {
    /* nothing is ringing in a recorder; the log is history, not a queue */
  }

  pendingCount(): number {
    return 0
  }

  setVolume(volume: number): void {
    this.volume = volume
  }

  getVolume(): number {
    return this.volume
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
  }

  isEnabled(): boolean {
    return this.enabled
  }

  onStateChange(listener: (state: string) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  audioSessionApplied(): boolean {
    return false
  }

  dispose(): void {
    this.listeners.clear()
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener(this.state())
  }
}

/* --------------------------------------------------------- recording voice */

/**
 * A speech scope that records the phrases handed to it. `createVoiceEngine`
 * primes itself with a single space inside `start()`, so that entry is filtered
 * out of `spoken` — it is not a cue anyone hears.
 */
export function createRecordingVoiceScope(): { spoken: string[]; scope: VoiceScope } {
  const spoken: string[] = []
  const synthesis: SpeechSynthesisLike = {
    speaking: false,
    pending: false,
    speak(utterance: SpeechUtteranceLike): void {
      if (utterance.text.trim() !== '') spoken.push(utterance.text)
    },
    cancel(): void {
      /* nothing is really talking */
    },
  }
  const createUtterance = (text: string): SpeechUtteranceLike => ({
    text,
    rate: 1,
    pitch: 1,
    volume: 1,
    lang: 'en-US',
    onend: null,
    onerror: null,
  })
  return { spoken, scope: { synthesis, createUtterance } }
}

/* -------------------------------------------------------- platform stubs */

/** A manually-fired visibility subscription, for the wake-lock tests. */
export function createVisibilityHarness(): {
  visible: boolean
  subscribe: (cb: () => void) => () => void
  isVisible: () => boolean
  fire: () => void
} {
  const callbacks = new Set<() => void>()
  const harness = {
    visible: true,
    subscribe(cb: () => void): () => void {
      callbacks.add(cb)
      return () => callbacks.delete(cb)
    },
    isVisible: (): boolean => harness.visible,
    fire(): void {
      for (const cb of [...callbacks]) cb()
    },
  }
  return harness
}
