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
  AudioNodeLike,
  AudioParamLike,
  GainNodeLike,
  OscillatorNodeLike,
} from '../audio/audioEngine'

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
