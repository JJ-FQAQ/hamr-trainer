/**
 * useAnimationFrame.ts — a rAF loop that writes to the DOM directly.
 *
 * The rule from Phase 1 stands: rendering must never feed back into the timing
 * engine. So the smooth parts of the live screen (the beep bar, the elapsed
 * clock, the rest countdown) do NOT go through React state. They read
 * `session.getSnapshot()` — a pure read — once per frame and poke a ref'd DOM
 * node. No setState, no re-render, no timer chained off a callback.
 */

import { useEffect, useRef } from 'react'

export function useAnimationFrame(active: boolean, callback: () => void): void {
  const cbRef = useRef(callback)
  cbRef.current = callback

  useEffect(() => {
    if (!active) return
    if (typeof requestAnimationFrame !== 'function') return
    let handle = 0
    let stopped = false
    const tick = () => {
      if (stopped) return
      try {
        cbRef.current()
      } catch {
        /* a render glitch must not kill the loop */
      }
      handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => {
      stopped = true
      cancelAnimationFrame(handle)
    }
  }, [active])
}
