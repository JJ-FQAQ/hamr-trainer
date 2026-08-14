import { useState } from 'react'
import { LevelPicker } from '../components/LevelPicker'
import { SafetyNotice } from '../components/SafetyNotice'
import { FirstRunCard } from '../components/FirstRunCard'
import { Stepper, formatMmSs } from '../components/Stepper'
import { workoutSummaryLine } from '../components/WorkoutCard'
import { restSeconds, shuttlesStep } from '../engine/workoutScheduler'
import type { Workout, WorkoutStep } from '../engine/workoutScheduler'
import { L5_L6_BRIDGE } from '../data/presets'

interface Props {
  showFirstRun: boolean
  onDismissFirstRun: () => void
  onStart: (workout: Workout) => void
  onTestSound: (workout: Workout) => void
  onOpenPresets: () => void
  audioSupported: boolean
}

function buildQuickWorkout(
  level: number,
  count: number,
  rounds: number,
  restSec: number,
): Workout {
  const steps: WorkoutStep[] = []
  for (let r = 0; r < rounds; r += 1) {
    if (r > 0 && restSec > 0) steps.push(restSeconds(restSec))
    steps.push(shuttlesStep(level, count))
  }
  const roundPart = rounds > 1 ? ` × ${rounds}` : ''
  return {
    id: 'quick',
    name: `Level ${level} × ${count}${roundPart}`,
    description: 'Quick session built on the Train screen.',
    steps,
    builtIn: false,
  }
}

export function TrainPage({
  showFirstRun,
  onDismissFirstRun,
  onStart,
  onTestSound,
  onOpenPresets,
  audioSupported,
}: Props) {
  const [level, setLevel] = useState(5)
  const [count, setCount] = useState(8)
  const [rounds, setRounds] = useState(3)
  const [restSec, setRestSec] = useState(120)

  const workout = buildQuickWorkout(level, count, rounds, restSec)

  return (
    <div className="page">
      {showFirstRun ? <FirstRunCard onDismiss={onDismissFirstRun} /> : null}

      <button type="button" className="jumpcard" onClick={onOpenPresets}>
        <span className="jumpcard__eyebrow">Fastest way in</span>
        <span className="jumpcard__title">{L5_L6_BRIDGE.name}</span>
        <span className="jumpcard__sub">{workoutSummaryLine(L5_L6_BRIDGE)}</span>
        <span className="jumpcard__go" aria-hidden="true">→</span>
      </button>

      <h2 className="page__h2">Build a quick session</h2>

      <LevelPicker level={level} onChange={setLevel} />

      <div className="controlgrid">
        <Stepper label="Shuttles per round" value={count} min={1} max={60} onChange={setCount} />
        <Stepper label="Rounds" value={rounds} min={1} max={20} onChange={setRounds} />
        <Stepper
          label="Rest between rounds"
          value={restSec}
          min={0}
          max={600}
          step={15}
          format={formatMmSs}
          hint={rounds > 1 ? undefined : 'Only used with 2+ rounds'}
          onChange={setRestSec}
        />
      </div>

      <p className="summaryline">{workoutSummaryLine(workout)}</p>

      <p className="volwarn" role="note">
        Turn your iPhone volume up before starting.
      </p>

      <button
        type="button"
        className="btn btn--secondary btn--block"
        onClick={() => onTestSound(workout)}
        disabled={!audioSupported}
      >
        Test sound
      </button>
      {!audioSupported ? (
        <p className="hint hint--warn">
          This browser has no Web Audio support, so the beep cannot play here.
        </p>
      ) : null}

      <button
        type="button"
        className="btn btn--primary btn--huge btn--block"
        onClick={() => onStart(workout)}
      >
        Start
      </button>

      <SafetyNotice />
    </div>
  )
}
