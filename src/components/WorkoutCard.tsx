import type { ReactNode } from 'react'
import { formatDistance, formatDuration } from '../engine/hamrTiming'
import { summarizeWorkout } from '../engine/workoutScheduler'
import type { Workout } from '../engine/workoutScheduler'

interface Props {
  workout: Workout
  onStart: (workout: Workout) => void
  flagship?: boolean
  actions?: ReactNode
}

export function workoutSummaryLine(workout: Workout): string {
  const s = summarizeWorkout(workout)
  const parts = [
    `${s.totalShuttles} shuttles`,
    formatDistance(s.totalMeters),
    s.manualShuttles > 0
      ? `${formatDuration(s.estimatedDurationMs)}+ (self-paced)`
      : `~${formatDuration(s.estimatedDurationMs)}`,
  ]
  if (s.roundCount > 1) parts.push(`${s.roundCount} rounds`)
  if (s.levelsTrained.length > 0) parts.push(`L${s.levelsTrained.join(', L')}`)
  return parts.join(' · ')
}

export function WorkoutCard({ workout, onStart, flagship, actions }: Props) {
  return (
    <article className={`wcard${flagship ? ' wcard--flagship' : ''}`}>
      {flagship ? <p className="wcard__flag">Start here</p> : null}
      <h3 className="wcard__name">{workout.name}</h3>
      <p className="wcard__stats">{workoutSummaryLine(workout)}</p>
      {workout.description ? <p className="wcard__desc">{workout.description}</p> : null}
      <div className="wcard__actions">
        <button type="button" className="btn btn--primary" onClick={() => onStart(workout)}>
          Start
        </button>
        {actions}
      </div>
    </article>
  )
}
