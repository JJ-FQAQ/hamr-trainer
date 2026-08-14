/**
 * wakeLock.ts — keep the screen on for the length of a workout, honestly.
 *
 * WHAT IS ACTUALLY TRUE ON iOS
 *
 * 1. Screen Wake Lock landed in a Safari TAB in 16.4, but it was BROKEN in
 *    Home Screen (standalone) web apps for two more years — `request()` would
 *    resolve and the screen would sleep anyway. It was only fixed in iOS 18.4
 *    (WebKit bug 254545). Installing to the Home Screen, which is exactly what
 *    we tell the user to do, was the configuration where it did not work.
 *    Consequence: `'wakeLock' in navigator` being true is NOT evidence the
 *    screen will stay on.
 * 2. The spec says the lock is released automatically whenever the document
 *    stops being visible. Switching apps and coming back therefore leaves you
 *    holding a dead sentinel, and NOTHING tells you except the `release` event.
 *    Consequence: re-request on every `visibilitychange` back to visible.
 * 3. `request()` can REJECT — Low Power Mode, low battery, or the UA simply
 *    declining. A rejected promise here is an ordinary Tuesday, not an error
 *    worth a crash, but it IS worth telling the user about, because the honest
 *    UI is "screen may sleep, keep it awake yourself" rather than a lie.
 *
 * So this manager never claims success it has not observed: `state.active`
 * means we are holding a sentinel that has not fired `release`, and nothing
 * else. Everything the UI shows about the wake lock comes from here.
 */

/* -------------------------------------------------------- minimal surface */

export interface WakeLockSentinelLike {
  readonly released: boolean
  release(): Promise<void>
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface WakeLockLike {
  request(type: string): Promise<WakeLockSentinelLike>
}

export interface WakeLockScope {
  wakeLock?: WakeLockLike | null
  /** Subscribe to visibility changes. Returns an unsubscribe function. */
  onVisibilityChange?: (callback: () => void) => () => void
  isVisible?: () => boolean
}

function globalWakeLockScope(): WakeLockScope {
  const nav = (globalThis as { navigator?: { wakeLock?: unknown } }).navigator
  const doc = (globalThis as {
    document?: {
      visibilityState?: string
      addEventListener?: (t: string, cb: () => void) => void
      removeEventListener?: (t: string, cb: () => void) => void
    }
  }).document

  const wakeLock =
    nav && typeof nav.wakeLock === 'object' && nav.wakeLock !== null
      ? (nav.wakeLock as WakeLockLike)
      : null

  return {
    wakeLock,
    isVisible: () => (doc?.visibilityState ? doc.visibilityState === 'visible' : true),
    onVisibilityChange: (callback) => {
      if (!doc?.addEventListener || !doc.removeEventListener) return () => undefined
      doc.addEventListener('visibilitychange', callback)
      return () => doc.removeEventListener?.('visibilitychange', callback)
    },
  }
}

/* -------------------------------------------------------------------- state */

export interface WakeLockState {
  /** The API exists. Says nothing about whether it works on this OS version. */
  supported: boolean
  /** We are holding a sentinel that has not been released. */
  active: boolean
  /** The user/app wants the screen kept awake — drives auto-reacquire. */
  requested: boolean
  /** Why the last `request()` failed, if it did. Shown to the user verbatim. */
  lastError: string | null
  /** How many times the browser took the lock away from us. Diagnostic. */
  autoReleaseCount: number
}

export interface WakeLockManagerOptions {
  scope?: WakeLockScope
  /** Re-request on visibilitychange -> visible. Default true. */
  reacquireOnVisible?: boolean
}

export interface WakeLockManager {
  /** MUST be called from a user gesture on iOS. Resolves to the real outcome. */
  request(): Promise<boolean>
  release(): Promise<void>
  getState(): WakeLockState
  subscribe(listener: (state: WakeLockState) => void): () => void
  dispose(): void
}

export function createWakeLockManager(
  options: WakeLockManagerOptions = {},
): WakeLockManager {
  const scope = options.scope ?? globalWakeLockScope()
  const api = scope.wakeLock ?? null
  const reacquireOnVisible = options.reacquireOnVisible ?? true

  const state: WakeLockState = {
    supported: api !== null,
    active: false,
    requested: false,
    lastError: null,
    autoReleaseCount: 0,
  }

  let sentinel: WakeLockSentinelLike | null = null
  let detachRelease: (() => void) | null = null
  let inFlight: Promise<boolean> | null = null
  let disposed = false
  const listeners = new Set<(state: WakeLockState) => void>()

  function emit(): void {
    const snapshot: WakeLockState = { ...state }
    for (const listener of [...listeners]) {
      try {
        listener(snapshot)
      } catch {
        /* a listener must never break the lock */
      }
    }
  }

  function detachSentinel(): void {
    if (detachRelease) {
      detachRelease()
      detachRelease = null
    }
    sentinel = null
  }

  async function acquire(): Promise<boolean> {
    if (disposed) return false
    if (!api) {
      state.lastError = 'Screen Wake Lock is not available in this browser.'
      state.active = false
      emit()
      return false
    }
    if (sentinel && !sentinel.released) {
      state.active = true
      emit()
      return true
    }

    try {
      const next = await api.request('screen')
      if (disposed) {
        void next.release().catch(() => undefined)
        return false
      }
      detachSentinel()
      sentinel = next
      const onRelease = (): void => {
        // The browser dropped it (page hidden, low power, OS policy). Record it
        // honestly; the visibilitychange handler is what tries again.
        state.active = false
        state.autoReleaseCount += 1
        emit()
      }
      try {
        next.addEventListener('release', onRelease)
        detachRelease = () => next.removeEventListener('release', onRelease)
      } catch {
        detachRelease = null
      }
      state.active = true
      state.lastError = null
      emit()
      return true
    } catch (error) {
      // Low Power Mode and low battery both land here. Not a crash — a fact.
      state.active = false
      state.lastError =
        error instanceof Error && error.message
          ? error.message
          : 'The browser refused to keep the screen awake.'
      emit()
      return false
    }
  }

  const detachVisibility = reacquireOnVisible
    ? (scope.onVisibilityChange?.(() => {
        if (!state.requested || disposed) return
        const visible = scope.isVisible ? scope.isVisible() : true
        if (!visible) return
        // Coming back from the app switcher: the old sentinel is dead whether
        // or not the `release` event was delivered, so always re-request.
        if (sentinel && sentinel.released) detachSentinel()
        if (!state.active) void acquire()
      }) ?? null)
    : null

  return {
    async request(): Promise<boolean> {
      state.requested = true
      emit()
      if (inFlight) return inFlight
      inFlight = acquire().finally(() => {
        inFlight = null
      })
      return inFlight
    },

    async release(): Promise<void> {
      state.requested = false
      const current = sentinel
      detachSentinel()
      state.active = false
      emit()
      if (!current || current.released) return
      try {
        await current.release()
      } catch {
        /* releasing an already-dead sentinel is not an error we care about */
      }
    },

    getState(): WakeLockState {
      return { ...state }
    },

    subscribe(listener): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    dispose(): void {
      disposed = true
      state.requested = false
      if (detachVisibility) detachVisibility()
      const current = sentinel
      detachSentinel()
      state.active = false
      listeners.clear()
      if (current && !current.released) {
        void current.release().catch(() => undefined)
      }
    },
  }
}
