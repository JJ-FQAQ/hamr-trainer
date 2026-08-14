import { formatIntervalSeconds, formatLevelSpeed } from '../engine/hamrTiming'
import { MAX_LEVEL, MIN_LEVEL } from '../data/hamrLevels'
import type { WorkoutStep } from '../engine/workoutScheduler'
import { formatMmSs } from './Stepper'

interface Props {
  step: WorkoutStep
  index: number
  roundIndex: number
  isFirst: boolean
  isLast: boolean
  onChange: (index: number, step: WorkoutStep) => void
  onMove: (index: number, delta: number) => void
  onRemove: (index: number) => void
}

const LEVELS = Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => MIN_LEVEL + i)

export function StepRow({
  step,
  index,
  roundIndex,
  isFirst,
  isLast,
  onChange,
  onMove,
  onRemove,
}: Props) {
  return (
    <li className="steprow">
      <div className="steprow__head">
        <span className="steprow__tag">
          {step.type === 'shuttles' ? 'Shuttles' : step.type === 'rest' ? 'Rest' : 'Self-paced'}
        </span>
        <span className="steprow__round">Round {roundIndex + 1}</span>
        <div className="steprow__ops">
          <button
            type="button"
            className="iconbtn"
            aria-label={`Move step ${index + 1} up`}
            disabled={isFirst}
            onClick={() => onMove(index, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="iconbtn"
            aria-label={`Move step ${index + 1} down`}
            disabled={isLast}
            onClick={() => onMove(index, 1)}
          >
            ↓
          </button>
          <button
            type="button"
            className="iconbtn iconbtn--danger"
            aria-label={`Delete step ${index + 1}`}
            onClick={() => onRemove(index)}
          >
            ✕
          </button>
        </div>
      </div>

      {step.type === 'shuttles' ? (
        <div className="steprow__body">
          <label className="field">
            <span className="field__label">Level</span>
            <select
              className="select"
              value={step.level}
              onChange={(e) =>
                onChange(index, { ...step, level: Number.parseInt(e.target.value, 10) })
              }
            >
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l} — {formatLevelSpeed(l)} · {formatIntervalSeconds(l)}s
                </option>
              ))}
            </select>
          </label>
          <MiniStepper
            label="Shuttles"
            value={step.count}
            min={1}
            max={99}
            onChange={(v) => onChange(index, { ...step, count: v })}
          />
        </div>
      ) : null}

      {step.type === 'rest' ? (
        <div className="steprow__body">
          <MiniStepper
            label="Duration"
            value={Math.round(step.durationMs / 1000)}
            min={0}
            max={900}
            stepBy={15}
            format={formatMmSs}
            onChange={(v) => onChange(index, { type: 'rest', durationMs: v * 1000 })}
          />
        </div>
      ) : null}

      {step.type === 'manual' ? (
        <div className="steprow__body">
          <label className="field field--grow">
            <span className="field__label">Label</span>
            <input
              className="input"
              type="text"
              value={step.label}
              onChange={(e) => onChange(index, { ...step, label: e.target.value })}
            />
          </label>
          <MiniStepper
            label="Counts as"
            value={step.count}
            min={1}
            max={99}
            onChange={(v) => onChange(index, { ...step, count: v })}
          />
        </div>
      ) : null}
    </li>
  )
}

interface MiniProps {
  label: string
  value: number
  min: number
  max: number
  stepBy?: number
  format?: (v: number) => string
  onChange: (v: number) => void
}

function MiniStepper({ label, value, min, max, stepBy = 1, format, onChange }: MiniProps) {
  const clamp = (v: number) => Math.min(max, Math.max(min, v))
  return (
    <div className="field">
      <span className="field__label">{label}</span>
      <div className="ministepper">
        <button
          type="button"
          className="iconbtn"
          aria-label={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => onChange(clamp(value - stepBy))}
        >
          −
        </button>
        <span className="ministepper__value">{format ? format(value) : value}</span>
        <button
          type="button"
          className="iconbtn"
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => onChange(clamp(value + stepBy))}
        >
          +
        </button>
      </div>
    </div>
  )
}
