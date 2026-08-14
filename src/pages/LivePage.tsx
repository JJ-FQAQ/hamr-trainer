/**
 * LivePage.tsx — the screen Jin reads from 20 m away, sweaty and gasping.
 *
 * Size hierarchy is the whole design: LEVEL, then SHUTTLE n / total, then
 * ROUND n / total, then the beep bar. Everything else is a small footer strip.
 *
 * The moving parts (beep bar, elapsed, distance, rest seconds) come from
 * `LiveReadouts`, which drive themselves off requestAnimationFrame and write to
 * the DOM directly. This component only re-renders when the session pushes a
 * real state change — a beep, a rest boundary, a pause.
 */

import { formatDistance } from '../engine/hamrTiming'
import {
  BeepProgressBar,
  DistanceReadout,
  ElapsedClock,
  RestCountdown,
} from '../components/LiveReadouts'
import type { SessionSnapshot, WorkoutSession } from '../hooks/sessionContract'

interface Props {
  session: WorkoutSession
  snapshot: SessionSnapshot
  isSimulation: boolean
  onPause: () => void
  onResume: () => void
  onStop: () => void
  onAdvanceManual: () => void
  onDone: () => void
}

export function LivePage({
  session,
  snapshot,
  isSimulation,
  onPause,
  onResume,
  onStop,
  onAdvanceManual,
  onDone,
}: Props) {
  const s = snapshot
  const moving = s.status !== 'paused' && s.status !== 'complete' && s.status !== 'idle'
  const paused = s.status === 'paused'

  return (
    <div className={`live live--${s.status}`}>
      <header className="live__top">
        <span className="live__name">{s.workoutName}</span>
        {paused ? <span className="live__badge">Paused</span> : null}
      </header>

      <main className="live__stage">
        {s.status === 'countdown' ? (
          <div className="live__countdown">
            <div className="live__countdown-number">{s.countdownLabel ?? '…'}</div>
            <p className="live__countdown-hint">Get on the line</p>
          </div>
        ) : null}

        {s.status === 'resting' ? (
          <div className="live__rest">
            <p className="live__rest-label">Rest</p>
            <RestCountdown session={session} active={moving} />
            <p className="live__rest-hint">
              Round {Math.min(s.roundCount, s.roundIndex + 2)} of {s.roundCount} next
            </p>
          </div>
        ) : null}

        {s.status === 'holding' ? (
          <div className="live__hold">
            <p className="live__hold-label">{s.manualHold?.label ?? 'Self-paced'}</p>
            <button type="button" className="btn btn--primary btn--massive" onClick={onAdvanceManual}>
              Next
            </button>
            <p className="live__hold-hint">Tap when you finish the round</p>
          </div>
        ) : null}

        {s.status === 'running' || s.status === 'paused' || s.status === 'complete' ? (
          <>
            <div className="live__levelblock">
              <span className="live__eyebrow">Level</span>
              <span className="live__level">{s.level ?? '—'}</span>
            </div>

            <div className="live__shuttleblock">
              <span className="live__eyebrow">Shuttle</span>
              <span className="live__shuttle">
                {s.shuttleInStep}
                <span className="live__of"> / {s.shuttlesInStepTotal}</span>
              </span>
            </div>

            {s.roundCount > 1 ? (
              <div className="live__roundblock">
                <span className="live__eyebrow">Round</span>
                <span className="live__round">
                  {Math.min(s.roundCount, s.roundIndex + 1)}
                  <span className="live__of"> / {s.roundCount}</span>
                </span>
              </div>
            ) : null}
          </>
        ) : null}

        {/* The bar tracks the gap between beeps. During a rest there are no
            beeps to track and it would just sit pinned at full, so the rest
            countdown is the timing display instead. */}
        {s.status !== 'holding' && s.status !== 'resting' ? (
          <BeepProgressBar session={session} active={moving} />
        ) : null}
      </main>

      <div className="live__metrics">
        <div className="metric">
          <span className="metric__label">Shuttles</span>
          <span className="metric__value">
            {s.globalShuttle}
            <span className="metric__of"> / {s.totalShuttles}</span>
          </span>
        </div>
        <div className="metric">
          <span className="metric__label">Distance</span>
          <DistanceReadout session={session} active={moving} />
        </div>
        <div className="metric">
          <span className="metric__label">Elapsed</span>
          <ElapsedClock session={session} active={moving} />
        </div>
      </div>

      <footer className="live__controls">
        {paused ? (
          <button type="button" className="btn btn--primary btn--grow btn--tall" onClick={onResume}>
            Resume
          </button>
        ) : (
          <button type="button" className="btn btn--secondary btn--grow btn--tall" onClick={onPause}>
            Pause
          </button>
        )}
        <button type="button" className="btn btn--danger btn--grow btn--tall" onClick={onStop}>
          Stop
        </button>
      </footer>

      {isSimulation ? (
        <button type="button" className="btn btn--done btn--block" onClick={onDone}>
          I&apos;m done
          <span className="btn__sub">
            Records L{s.level ?? '—'} · shuttle {s.shuttleInLevel} · {formatDistance(s.totalMeters)}
          </span>
        </button>
      ) : null}
    </div>
  )
}
