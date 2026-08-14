/**
 * BuilderPage.tsx — build and edit custom workouts.
 *
 * The step list is FLAT, exactly like the data model. That is not laziness: the
 * flagship L5 -> L6 Bridge is 6+2, then 5+3, then 4+4, so a "rounds x reps"
 * editor could not express it. Rounds are shown as a derived label
 * (`stepRoundIndices`) and never as an input.
 */

import { useCallback, useEffect, useState } from 'react'
import { SafetyNotice } from '../components/SafetyNotice'
import { StepRow } from '../components/StepRow'
import { workoutSummaryLine } from '../components/WorkoutCard'
import { BUILT_IN_WORKOUTS, cloneWorkout } from '../data/presets'
import {
  manualStep,
  restSeconds,
  shuttlesStep,
  stepRoundIndices,
  validateWorkout,
} from '../engine/workoutScheduler'
import type { Workout, WorkoutStep } from '../engine/workoutScheduler'
import {
  createCustomWorkout,
  deleteCustomWorkout,
  duplicateWorkout,
  generateId,
  updateCustomWorkout,
} from '../storage/localStorage'

interface Props {
  customWorkouts: Workout[]
  refresh: () => void
  onStart: (workout: Workout) => void
  /** Id handed over from the Presets tab's Edit button, consumed once. */
  editId: string | null
  onEditConsumed: () => void
}

function emptyDraft(): Workout {
  return {
    id: generateId('workout'),
    name: 'New workout',
    steps: [shuttlesStep(5, 8), restSeconds(120), shuttlesStep(5, 8)],
    builtIn: false,
  }
}

export function BuilderPage({
  customWorkouts,
  refresh,
  onStart,
  editId,
  onEditConsumed,
}: Props) {
  const [draft, setDraft] = useState<Workout | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [duplicateSource, setDuplicateSource] = useState('')

  useEffect(() => {
    if (!editId) return
    const found = customWorkouts.find((w) => w.id === editId)
    if (found) {
      setDraft(cloneWorkout(found))
      setIsNew(false)
    }
    onEditConsumed()
  }, [editId, customWorkouts, onEditConsumed])

  const patchStep = useCallback((index: number, step: WorkoutStep) => {
    setDraft((d) => {
      if (!d) return d
      const steps = [...d.steps]
      steps[index] = step
      return { ...d, steps }
    })
  }, [])

  const moveStep = useCallback((index: number, delta: number) => {
    setDraft((d) => {
      if (!d) return d
      const target = index + delta
      if (target < 0 || target >= d.steps.length) return d
      const steps = [...d.steps]
      const [moved] = steps.splice(index, 1)
      steps.splice(target, 0, moved)
      return { ...d, steps }
    })
  }, [])

  const removeStep = useCallback((index: number) => {
    setDraft((d) => (d ? { ...d, steps: d.steps.filter((_, i) => i !== index) } : d))
  }, [])

  const addStep = useCallback((step: WorkoutStep) => {
    setDraft((d) => (d ? { ...d, steps: [...d.steps, step] } : d))
  }, [])

  function save() {
    if (!draft) return
    if (validateWorkout(draft).length > 0) return
    if (isNew) {
      createCustomWorkout({ id: draft.id, name: draft.name, description: draft.description, steps: draft.steps })
    } else {
      const updated = updateCustomWorkout(draft.id, {
        name: draft.name,
        description: draft.description,
        steps: draft.steps,
      })
      // The record was deleted in another tab; keep the user's work.
      if (!updated) {
        createCustomWorkout({ id: draft.id, name: draft.name, description: draft.description, steps: draft.steps })
      }
    }
    refresh()
    setDraft(null)
    setIsNew(false)
  }

  if (draft) {
    const issues = validateWorkout(draft)
    const rounds = stepRoundIndices(draft)
    return (
      <div className="page">
        <h2 className="page__h2">{isNew ? 'New workout' : 'Edit workout'}</h2>

        <label className="field field--block">
          <span className="field__label">Name</span>
          <input
            className="input"
            type="text"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>

        <p className="summaryline">{workoutSummaryLine(draft)}</p>

        <ul className="steplist">
          {draft.steps.map((step, i) => (
            <StepRow
              key={`${i}-${step.type}`}
              step={step}
              index={i}
              roundIndex={rounds[i] ?? 0}
              isFirst={i === 0}
              isLast={i === draft.steps.length - 1}
              onChange={patchStep}
              onMove={moveStep}
              onRemove={removeStep}
            />
          ))}
        </ul>

        <div className="addrow">
          <button type="button" className="btn btn--ghost" onClick={() => addStep(shuttlesStep(5, 8))}>
            + Shuttles
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => addStep(restSeconds(120))}>
            + Rest
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => addStep(manualStep('20m out, 20m back', 2))}
          >
            + Self-paced
          </button>
        </div>

        {issues.length > 0 ? (
          <ul className="issues">
            {issues.map((issue) => (
              <li key={`${issue.stepIndex}-${issue.message}`}>
                {issue.stepIndex >= 0 ? `Step ${issue.stepIndex + 1}: ` : ''}
                {issue.message}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="addrow">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              setDraft(null)
              setIsNew(false)
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary btn--grow"
            disabled={issues.length > 0}
            onClick={save}
          >
            Save
          </button>
        </div>

        <SafetyNotice />
      </div>
    )
  }

  return (
    <div className="page">
      <button
        type="button"
        className="btn btn--primary btn--block"
        onClick={() => {
          setDraft(emptyDraft())
          setIsNew(true)
        }}
      >
        New workout
      </button>

      <h2 className="page__h2">Start from a preset</h2>
      <div className="field field--block">
        <span className="field__label">Duplicate a built-in, then edit your copy</span>
        <div className="addrow">
          <select
            className="select select--grow"
            value={duplicateSource}
            onChange={(e) => setDuplicateSource(e.target.value)}
          >
            <option value="">Choose a preset…</option>
            {BUILT_IN_WORKOUTS.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={!duplicateSource}
            onClick={() => {
              const source = BUILT_IN_WORKOUTS.find((w) => w.id === duplicateSource)
              if (!source) return
              const copy = duplicateWorkout(source)
              refresh()
              setDraft(cloneWorkout(copy))
              setIsNew(false)
              setDuplicateSource('')
            }}
          >
            Duplicate
          </button>
        </div>
      </div>

      <h2 className="page__h2">Your workouts</h2>
      {customWorkouts.length === 0 ? (
        <p className="empty">No custom workouts yet.</p>
      ) : (
        <div className="cardlist">
          {customWorkouts.map((w) => (
            <article className="wcard" key={w.id}>
              <h3 className="wcard__name">{w.name}</h3>
              <p className="wcard__stats">{workoutSummaryLine(w)}</p>
              <div className="wcard__actions">
                <button type="button" className="btn btn--primary" onClick={() => onStart(w)}>
                  Start
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    setDraft(cloneWorkout(w))
                    setIsNew(false)
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    duplicateWorkout(w)
                    refresh()
                  }}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--danger-text"
                  onClick={() => {
                    if (!window.confirm(`Delete "${w.name}"? This cannot be undone.`)) return
                    deleteCustomWorkout(w.id)
                    refresh()
                  }}
                >
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <SafetyNotice />
    </div>
  )
}
