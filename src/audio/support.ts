/**
 * support.ts — runtime feature detection for the four platform capabilities
 * this app has to survive without.
 *
 * Every one of these is a real, verified iOS gap, and every one of them is
 * detected at RUNTIME rather than assumed from a version string:
 *
 * 1. `navigator.audioSession` — the ONLY documented way to stop the iPhone
 *    silent/ring switch from muting Web Audio (the session type defaults to
 *    `ambient`; `playback` ignores the switch). WebKit bug 237322. Safari-only,
 *    flagged Experimental, and the first shipping version is genuinely
 *    disputed: MDN's browser-compat data says iOS 16.4, a WebKit engineer says
 *    iOS 17. That disagreement is exactly why this is an `in` check and never a
 *    UA/version test.
 *    We set `playback`, NOT `play-and-record` — the record types can route
 *    output to the earpiece, which is useless when the phone is on the grass
 *    20 m away.
 * 2. `navigator.wakeLock` — Screen Wake Lock. Present in a Safari TAB from
 *    16.4, but BROKEN in Home Screen (standalone) web apps until iOS 18.4
 *    (WebKit bug 254545). Presence of the API is therefore not proof it works,
 *    and `request()` can reject outright under Low Power Mode. See wakeLock.ts.
 * 3. `navigator.vibrate` — does not exist on iOS Safari at ANY version
 *    (caniuse: unsupported 3.2 through 26.5). Haptics are decoration; nothing
 *    about the workout's timing may depend on them.
 * 4. `speechSynthesis` — present on iOS, but its gesture requirements,
 *    mid-session reliability and whether it ducks Web Audio are UNVERIFIED by
 *    us. Voice is layered OVER the beep, never instead of it.
 *
 * Nothing here touches a global at module load: this file is imported by code
 * that runs under vitest's `node` environment, where `window` does not exist.
 */

export interface FeatureSupport {
  /** `navigator.audioSession` exists — we can ask iOS to ignore the ring switch. */
  audioSession: boolean
  /** `navigator.wakeLock` exists. NOT a promise that `request()` will resolve. */
  wakeLock: boolean
  /** `navigator.vibrate` exists. Always false on iOS. */
  vibrate: boolean
  /** `speechSynthesis` + `SpeechSynthesisUtterance` both exist. */
  speech: boolean
}

/**
 * Injectable view of the globals, so tests can present a platform with any
 * subset of these features (including none at all) without touching real ones.
 */
export interface SupportScope {
  navigator?: unknown
  window?: unknown
}

function globalScope(): SupportScope {
  const g = globalThis as { navigator?: unknown; window?: unknown }
  return { navigator: g.navigator, window: g.window ?? globalThis }
}

function hasKey(target: unknown, key: string): boolean {
  if (target === null || target === undefined) return false
  if (typeof target !== 'object' && typeof target !== 'function') return false
  try {
    return key in (target as object)
  } catch {
    return false
  }
}

function isFunction(target: unknown, key: string): boolean {
  if (!hasKey(target, key)) return false
  try {
    return typeof (target as Record<string, unknown>)[key] === 'function'
  } catch {
    return false
  }
}

/**
 * Detect all four capabilities. Never throws, works with no DOM at all, and
 * returns all-false rather than partial data when the scope is empty.
 */
export function detectSupport(scope: SupportScope = globalScope()): FeatureSupport {
  const nav = scope.navigator
  const win = scope.window
  return {
    audioSession: hasKey(nav, 'audioSession'),
    wakeLock: hasKey(nav, 'wakeLock'),
    vibrate: isFunction(nav, 'vibrate'),
    speech: hasKey(win, 'speechSynthesis') && hasKey(win, 'SpeechSynthesisUtterance'),
  }
}

/** Everything off. Handy as a default for headless/SSR paths. */
export const NO_SUPPORT: FeatureSupport = {
  audioSession: false,
  wakeLock: false,
  vibrate: false,
  speech: false,
}

/** The audio session types WebKit exposes. We only ever want `playback`. */
export type AudioSessionType = 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record'

/**
 * Ask iOS to treat this page as media playback so the hardware mute switch
 * stops silencing our beeps.
 *
 * MUST be called before the first sound, and is safest inside the same user
 * gesture that unlocks the AudioContext. Returns whether the assignment
 * actually went through — a silent failure here is the difference between a
 * working field tool and a phone that looks fine and makes no noise.
 */
export function applyPlaybackAudioSession(scope: SupportScope = globalScope()): boolean {
  const nav = scope.navigator as { audioSession?: { type?: string } } | undefined
  if (!nav) return false
  try {
    const session = nav.audioSession
    if (!session || typeof session !== 'object') return false
    session.type = 'playback'
    // Read it back: assignment to an unknown enum value can be a no-op.
    return session.type === 'playback'
  } catch {
    return false
  }
}
