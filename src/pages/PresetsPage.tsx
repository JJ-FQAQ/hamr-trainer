import { SafetyNotice } from '../components/SafetyNotice'
import { WorkoutCard } from '../components/WorkoutCard'
import { BUILT_IN_WORKOUTS, L5_L6_BRIDGE } from '../data/presets'
import type { Workout } from '../engine/workoutScheduler'

interface Props {
  customWorkouts: Workout[]
  onStart: (workout: Workout) => void
  onTestSound: (workout: Workout) => void
  onEditCustom: (workout: Workout) => void
  audioSupported: boolean
}

export function PresetsPage({
  customWorkouts,
  onStart,
  onTestSound,
  onEditCustom,
  audioSupported,
}: Props) {
  return (
    <div className="page">
      <div className="presets__prestart">
        <p className="volwarn" role="note">
          Turn your iPhone volume up before starting.
        </p>
        <button
          type="button"
          className="btn btn--secondary btn--block"
          onClick={() => onTestSound(L5_L6_BRIDGE)}
          disabled={!audioSupported}
        >
          Test sound
        </button>
        {!audioSupported ? (
          <p className="hint hint--warn">
            This browser has no Web Audio support, so the beep cannot play here.
          </p>
        ) : null}
      </div>

      <h2 className="page__h2">Built-in workouts</h2>
      <div className="cardlist">
        {BUILT_IN_WORKOUTS.map((w, i) => (
          <WorkoutCard key={w.id} workout={w} onStart={onStart} flagship={i === 0} />
        ))}
      </div>

      <h2 className="page__h2">Your workouts</h2>
      {customWorkouts.length === 0 ? (
        <p className="empty">
          Nothing saved yet. Build one on the Builder tab, or duplicate a preset there.
        </p>
      ) : (
        <div className="cardlist">
          {customWorkouts.map((w) => (
            <WorkoutCard
              key={w.id}
              workout={w}
              onStart={onStart}
              actions={
                <button type="button" className="btn btn--ghost" onClick={() => onEditCustom(w)}>
                  Edit
                </button>
              }
            />
          ))}
        </div>
      )}

      <SafetyNotice />
    </div>
  )
}
