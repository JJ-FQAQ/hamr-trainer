/**
 * voice.ts — optional spoken cues, layered OVER the beep. Never instead of it.
 *
 * WHY THIS FILE REFUSES TO BE LOAD-BEARING
 *
 * `SpeechSynthesis` on iOS is the least verified thing in this app. We do not
 * know, and have not tested on hardware:
 *   - whether the first `speak()` needs its own user gesture,
 *   - whether it keeps working after 15 minutes of a backgrounded/locked screen,
 *   - whether it DUCKS the Web Audio output (macOS ducks other audio while
 *     speaking; if iOS does the same, a spoken cue could bury a shuttle beep),
 *   - what happens when a `speak()` is issued while a previous one is still
 *     talking (queue vs. drop vs. stall).
 *
 * So the contract here is deliberately weak: every entry point is wrapped, every
 * failure is swallowed and reported as a boolean, and NOTHING in the timing path
 * ever awaits or observes speech. Turn voice off entirely and the workout is
 * still fully runnable on tones alone. That is the acceptance criterion.
 *
 * Utterances are also kept SHORT ("Level 6", not "Moving up to level six now")
 * because a long phrase can still be talking when the next shuttle beep lands.
 */

/* -------------------------------------------------------- minimal surface */

export interface SpeechUtteranceLike {
  text: string
  rate: number
  pitch: number
  volume: number
  lang: string
  onend: (() => void) | null
  onerror: (() => void) | null
}

export interface SpeechSynthesisLike {
  readonly speaking: boolean
  readonly pending: boolean
  speak(utterance: SpeechUtteranceLike): void
  cancel(): void
}

export interface VoiceScope {
  synthesis?: SpeechSynthesisLike | null
  createUtterance?: ((text: string) => SpeechUtteranceLike) | null
}

function globalVoiceScope(): VoiceScope {
  const g = globalThis as {
    speechSynthesis?: unknown
    SpeechSynthesisUtterance?: new (text: string) => unknown
  }
  const synth = g.speechSynthesis
  const Utterance = g.SpeechSynthesisUtterance
  if (!synth || typeof Utterance !== 'function') return { synthesis: null, createUtterance: null }
  return {
    synthesis: synth as SpeechSynthesisLike,
    createUtterance: (text: string) => new Utterance(text) as SpeechUtteranceLike,
  }
}

/* ------------------------------------------------------------------ phrases */

/** "Level 6". Kept to two words so it fits between two beeps at level 21. */
export function levelPhrase(level: number): string {
  return `Level ${level}`
}

export const VOICE_LINES = {
  go: 'Go',
  rest: 'Rest',
  ready: 'Ready',
  halfway: 'Halfway',
  lastOne: 'Last one',
  complete: 'Workout complete',
} as const

/* ------------------------------------------------------------------- engine */

export interface VoiceEngineOptions {
  enabled?: boolean
  /** 0.1..10. 1.1 is a touch quick, which keeps phrases out of the next beep. */
  rate?: number
  pitch?: number
  volume?: number
  lang?: string
  scope?: VoiceScope
}

export interface VoiceEngine {
  /** The API exists. Says nothing about whether it will actually be audible. */
  readonly supported: boolean
  isEnabled(): boolean
  setEnabled(enabled: boolean): void
  setVolume(volume: number): void
  /**
   * Speak a short phrase. Returns whether the call was HANDED OFF, not whether
   * it was heard. Never throws, never returns a promise, never blocks.
   */
  speak(text: string, options?: { interrupt?: boolean }): boolean
  /**
   * Call inside the same user gesture that unlocks audio. Speaks a single space
   * so that iOS, if it does gate the first utterance on a gesture, has had one.
   * Harmless everywhere else.
   */
  prime(): boolean
  cancel(): void
  /** How many `speak()` calls were handed off. Test/diagnostic hook. */
  spokenCount(): number
  dispose(): void
}

export function createVoiceEngine(options: VoiceEngineOptions = {}): VoiceEngine {
  const scope = options.scope ?? globalVoiceScope()
  const synthesis = scope.synthesis ?? null
  const createUtterance = scope.createUtterance ?? null
  const supported = Boolean(synthesis && createUtterance)

  let enabled = options.enabled ?? true
  let volume = clamp01(options.volume ?? 1)
  const rate = options.rate ?? 1.1
  const pitch = options.pitch ?? 1
  const lang = options.lang ?? 'en-US'
  let spoken = 0
  let primed = false

  function clamp01(v: number): number {
    if (!Number.isFinite(v)) return 0
    return Math.min(1, Math.max(0, v))
  }

  function say(text: string, interrupt: boolean): boolean {
    if (!supported || !enabled) return false
    if (!synthesis || !createUtterance) return false
    try {
      // Dropping a half-spoken phrase is better than queueing behind it: a cue
      // that arrives late is worse than no cue, because it describes the past.
      if (interrupt && (synthesis.speaking || synthesis.pending)) {
        synthesis.cancel()
      }
      const utterance = createUtterance(text)
      utterance.rate = rate
      utterance.pitch = pitch
      utterance.volume = volume
      utterance.lang = lang
      synthesis.speak(utterance)
      spoken += 1
      return true
    } catch {
      return false
    }
  }

  return {
    supported,

    isEnabled(): boolean {
      return supported && enabled
    },

    setEnabled(next: boolean): void {
      enabled = next
      if (!enabled) {
        try {
          synthesis?.cancel()
        } catch {
          /* ignore */
        }
      }
    },

    setVolume(next: number): void {
      volume = clamp01(next)
    },

    speak(text: string, opts: { interrupt?: boolean } = {}): boolean {
      return say(text, opts.interrupt ?? true)
    },

    prime(): boolean {
      if (primed) return true
      primed = true
      // A single space: no audible output, but it counts as "spoke once inside
      // a gesture" for any engine that requires that.
      return say(' ', false)
    },

    cancel(): void {
      try {
        synthesis?.cancel()
      } catch {
        /* ignore */
      }
    },

    spokenCount(): number {
      return spoken
    },

    dispose(): void {
      enabled = false
      try {
        synthesis?.cancel()
      } catch {
        /* ignore */
      }
    },
  }
}
