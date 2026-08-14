/**
 * LiveReadouts.tsx — the parts of the live screen that must move every frame.
 *
 * Each of these reads `session.getSnapshot()` inside a requestAnimationFrame
 * loop and writes to a DOM node through a ref. None of them call setState, so
 * none of them cause a React render, and none of them can push work back into
 * the timing engine. The engine is never asked to do anything here — only read.
 */

import { useRef } from 'react'
import { formatDuration } from '../engine/hamrTiming'
import { useAnimationFrame } from '../hooks/useAnimationFrame'
import type { WorkoutSession } from '../hooks/sessionContract'

interface SessionProp {
  session: WorkoutSession
  active: boolean
}

/**
 * Fills toward the next beep and snaps back to empty at the beep. Driven by
 * transform (compositor-only) rather than width, so it costs no layout.
 */
export function BeepProgressBar({ session, active }: SessionProp) {
  const fillRef = useRef<HTMLDivElement | null>(null)
  const lastRef = useRef(-1)

  useAnimationFrame(active, () => {
    const node = fillRef.current
    if (!node) return
    const p = session.getSnapshot().beepProgress
    if (Math.abs(p - lastRef.current) < 0.002) return
    lastRef.current = p
    node.style.transform = `scaleX(${p})`
  })

  return (
    <div className="beepbar" role="presentation">
      <div className="beepbar__fill" ref={fillRef} />
    </div>
  )
}

/** Elapsed clock. Only touches the DOM when the rendered string changes. */
export function ElapsedClock({ session, active }: SessionProp) {
  const ref = useRef<HTMLSpanElement | null>(null)
  const lastRef = useRef('')

  useAnimationFrame(active, () => {
    const node = ref.current
    if (!node) return
    const text = formatDuration(session.getSnapshot().elapsedMs)
    if (text === lastRef.current) return
    lastRef.current = text
    node.textContent = text
  })

  return <span ref={ref} className="metric__value">0:00</span>
}

/** Big seconds-remaining readout during a rest step. */
export function RestCountdown({ session, active }: SessionProp) {
  const ref = useRef<HTMLDivElement | null>(null)
  const lastRef = useRef(-1)

  useAnimationFrame(active, () => {
    const node = ref.current
    if (!node) return
    const secs = session.getSnapshot().restSecondsRemaining
    const value = secs === null ? 0 : secs
    if (value === lastRef.current) return
    lastRef.current = value
    node.textContent = String(value)
  })

  return <div ref={ref} className="live__rest-number">0</div>
}

/** Distance covered, live. */
export function DistanceReadout({ session, active }: SessionProp) {
  const ref = useRef<HTMLSpanElement | null>(null)
  const lastRef = useRef('')

  useAnimationFrame(active, () => {
    const node = ref.current
    if (!node) return
    const meters = session.getSnapshot().totalMeters
    const text = meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`
    if (text === lastRef.current) return
    lastRef.current = text
    node.textContent = text
  })

  return <span ref={ref} className="metric__value">0 m</span>
}
