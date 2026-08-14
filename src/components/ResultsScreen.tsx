import { useState } from 'react'
import { formatDistance, formatDuration } from '../engine/hamrTiming'
import { addHistoryEntry } from '../storage/localStorage'
import type { LegsFeel } from '../storage/localStorage'
import type { WorkoutResult } from '../hooks/workoutResult'

interface Props {
  result: WorkoutResult
  onDone: () => void
  onDiscard: () => void
}

const RPE_VALUES = [1, 2, 3, 4, 5] as const
const RPE_WORDS = ['Easy', 'Steady', 'Hard', 'Very hard', 'All out']

/** Screen wording -> stored `turnQuality` (1-5, from Phase 1's schema). */
const TURN_OPTIONS = [
  { label: 'Good', value: 5 },
  { label: 'Okay', value: 3 },
  { label: 'Poor', value: 1 },
] as const

/** Screen wording -> stored `LegsFeel`. "Pain" maps to the schema's 'dead'. */
const LEG_OPTIONS: { label: string; value: LegsFeel }[] = [
  { label: 'Fresh', value: 'fresh' },
  { label: 'Normal', value: 'normal' },
  { label: 'Heavy', value: 'heavy' },
  { label: 'Pain', value: 'dead' },
]

export function ResultsScreen({ result, onDone, onDiscard }: Props) {
  const [rpe, setRpe] = useState<number | null>(null)
  const [turnQuality, setTurnQuality] = useState<number | null>(null)
  const [legs, setLegs] = useState<LegsFeel | null>(null)
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  function save() {
    if (saving) return
    setSaving(true)
    addHistoryEntry({
      workoutId: result.workoutId,
      workoutName: result.workoutName,
      durationMs: result.durationMs,
      totalShuttles: result.totalShuttles,
      totalMeters: result.totalMeters,
      levelsTrained: result.levelsTrained,
      completed: result.completed,
      rpe: rpe ?? undefined,
      turnQuality: turnQuality ?? undefined,
      legs: legs ?? undefined,
      notes: notes.trim() ? notes.trim() : undefined,
    })
    onDone()
  }

  return (
    <div className="results">
      <div className="results__scroll">
        <p className="results__eyebrow">{result.completed ? 'Workout complete' : 'Stopped early'}</p>
        <h1 className="results__title">{result.workoutName}</h1>

        <div className="results__grid">
          <Stat label="Duration" value={formatDuration(result.durationMs)} />
          <Stat label="Shuttles" value={String(result.totalShuttles)} />
          <Stat label="Distance" value={formatDistance(result.totalMeters)} />
          <Stat label="Highest level" value={result.highestLevel ? `L${result.highestLevel}` : '—'} />
          <Stat label="Rounds" value={`${result.roundsReached} / ${result.roundCount}`} />
          <Stat
            label="Last shuttle"
            value={
              result.highestLevel
                ? `L${result.highestLevel} · #${result.lastShuttleInLevel}`
                : '—'
            }
          />
        </div>

        {result.isSimulation ? (
          <p className="results__notice">
            This is a <strong>training record</strong> from a self-run simulation. It is not an
            official PFA score and carries no scoring authority.
          </p>
        ) : null}

        <fieldset className="results__field">
          <legend>How hard was it? (RPE)</legend>
          <div className="chiprow">
            {RPE_VALUES.map((v, i) => (
              <button
                key={v}
                type="button"
                className={`chip${rpe === v ? ' is-active' : ''}`}
                onClick={() => setRpe(rpe === v ? null : v)}
              >
                <span className="chip__big">{v}</span>
                <span className="chip__small">{RPE_WORDS[i]}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="results__field">
          <legend>Turn quality</legend>
          <div className="chiprow">
            {TURN_OPTIONS.map((o) => (
              <button
                key={o.label}
                type="button"
                className={`chip${turnQuality === o.value ? ' is-active' : ''}`}
                onClick={() => setTurnQuality(turnQuality === o.value ? null : o.value)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="results__field">
          <legend>Legs</legend>
          <div className="chiprow">
            {LEG_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                className={`chip${legs === o.value ? ' is-active' : ''}`}
                onClick={() => setLegs(legs === o.value ? null : o.value)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="results__field">
          <legend>Notes</legend>
          <textarea
            className="textarea"
            rows={3}
            value={notes}
            placeholder="Wind, track surface, how the turns felt…"
            onChange={(e) => setNotes(e.target.value)}
          />
        </fieldset>
      </div>

      <div className="results__actions">
        <button type="button" className="btn btn--ghost" onClick={onDiscard}>
          Discard
        </button>
        <button type="button" className="btn btn--primary btn--grow" onClick={save}>
          Save to history
        </button>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="statbox">
      <span className="statbox__label">{label}</span>
      <span className="statbox__value">{value}</span>
    </div>
  )
}
