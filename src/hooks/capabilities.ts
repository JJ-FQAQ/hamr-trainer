/**
 * capabilities.ts — honest feature detection.
 *
 * The Settings screen has to know what the device can do BEFORE a session
 * exists, so it cannot wait for `session.supports`. This does the same probe.
 * When a session is live, `useWorkoutSession` prefers that session's own
 * `supports` object over this — the running engine is the authority.
 *
 * Nothing here constructs an AudioContext. Constructing one outside a user
 * gesture is exactly what iOS punishes; presence of the constructor is all we
 * need to answer "could audio work at all".
 */

import type { SessionSupports } from './sessionContract'

type MaybeAudioWindow = Window &
  typeof globalThis & {
    webkitAudioContext?: unknown
    AudioContext?: unknown
  }

export function detectSupports(): SessionSupports {
  if (typeof window === 'undefined') {
    return { audioSession: false, wakeLock: false, vibrate: false, speech: false }
  }
  const w = window as MaybeAudioWindow

  const audioSession =
    typeof w.AudioContext === 'function' || typeof w.webkitAudioContext === 'function'

  const wakeLock =
    typeof navigator !== 'undefined' &&
    typeof (navigator as Navigator & { wakeLock?: unknown }).wakeLock === 'object' &&
    (navigator as Navigator & { wakeLock?: unknown }).wakeLock !== null

  // navigator.vibrate is simply absent on iOS Safari. Do not ship a toggle for it.
  const vibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'

  // `in` deliberately, NOT `window.speechSynthesis`. Reading the property runs
  // its getter, which lazily builds the SpeechSynthesis object and can spawn a
  // platform TTS service process just to answer "is this supported". Checking
  // for the key answers the same question and touches nothing.
  const speech = 'speechSynthesis' in w && typeof w.SpeechSynthesisUtterance === 'function'

  return { audioSession, wakeLock, vibrate, speech }
}

/** Plain-language reason a control is disabled, or null when it is fine. */
export function unsupportedReason(
  supports: SessionSupports,
  feature: keyof SessionSupports,
): string | null {
  if (supports[feature]) return null
  switch (feature) {
    case 'audioSession':
      return 'This browser has no Web Audio support, so the beep cannot play.'
    case 'wakeLock':
      return 'This browser has no Screen Wake Lock API. Set your auto-lock to Never instead.'
    case 'vibrate':
      return 'iPhone Safari does not let a web page vibrate.'
    case 'speech':
      return 'This browser has no speech synthesis, so spoken cues are unavailable.'
    default:
      return 'Not supported on this device.'
  }
}
