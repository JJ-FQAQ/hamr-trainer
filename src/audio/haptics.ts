/**
 * haptics.ts — buzz cues, for the platforms that have them.
 *
 * `navigator.vibrate` DOES NOT EXIST on iOS Safari at any version (caniuse:
 * unsupported from 3.2 through 26.5, in the tab and in a Home Screen web app).
 * There is no polyfill and no workaround — the Vibration API is simply not
 * implemented by WebKit on iOS.
 *
 * So this module exists for Android and for the desktop dev loop, and its only
 * job on the target device is to report `supported === false` cleanly so the UI
 * can HIDE the toggle instead of offering a switch that does nothing. Nothing
 * about the workout's timing may ever depend on a pulse landing.
 */

export interface HapticsScope {
  vibrate?: ((pattern: number | number[]) => boolean) | null
}

function globalHapticsScope(): HapticsScope {
  const nav = (globalThis as { navigator?: { vibrate?: unknown } }).navigator
  if (!nav || typeof nav.vibrate !== 'function') return { vibrate: null }
  const fn = nav.vibrate as (pattern: number | number[]) => boolean
  return { vibrate: (pattern) => fn.call(nav, pattern) }
}

/**
 * Patterns are in ms, alternating buzz/pause. They mirror the tone vocabulary:
 * one short pulse for a shuttle, a distinct rhythm for anything that means
 * "something changed".
 */
export const HAPTIC_PATTERNS = {
  shuttle: 35,
  levelChange: [50, 70, 50],
  countdown: 20,
  go: 160,
  restStart: [40, 60, 40, 60, 40],
  restWarning: 20,
  roundComplete: [70, 80, 70],
  workoutComplete: [90, 70, 90, 70, 220],
} as const satisfies Record<string, number | readonly number[]>

export type HapticPattern = keyof typeof HAPTIC_PATTERNS

export interface HapticsOptions {
  enabled?: boolean
  scope?: HapticsScope
}

export interface Haptics {
  readonly supported: boolean
  isEnabled(): boolean
  setEnabled(enabled: boolean): void
  /** Returns whether the pulse was handed off. Never throws. */
  pulse(pattern: HapticPattern | number | number[]): boolean
  stop(): void
  /** Diagnostic hook for tests. */
  pulseCount(): number
}

export function createHaptics(options: HapticsOptions = {}): Haptics {
  const scope = options.scope ?? globalHapticsScope()
  const vibrate = scope.vibrate ?? null
  const supported = typeof vibrate === 'function'
  let enabled = options.enabled ?? true
  let count = 0

  function resolve(pattern: HapticPattern | number | number[]): number | number[] {
    if (typeof pattern === 'number') return pattern
    if (Array.isArray(pattern)) return pattern
    const named = HAPTIC_PATTERNS[pattern]
    return typeof named === 'number' ? named : [...named]
  }

  return {
    supported,

    isEnabled(): boolean {
      return supported && enabled
    },

    setEnabled(next: boolean): void {
      enabled = next
    },

    pulse(pattern): boolean {
      if (!supported || !enabled || !vibrate) return false
      try {
        vibrate(resolve(pattern))
        count += 1
        return true
      } catch {
        return false
      }
    },

    stop(): void {
      if (!supported || !vibrate) return
      try {
        vibrate(0)
      } catch {
        /* ignore */
      }
    },

    pulseCount(): number {
      return count
    },
  }
}
