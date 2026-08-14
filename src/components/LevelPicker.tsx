import { formatIntervalSeconds, formatLevelSpeed } from '../engine/hamrTiming'
import { MAX_LEVEL, MIN_LEVEL, levelShuttleCount } from '../data/hamrLevels'

interface Props {
  level: number
  onChange: (level: number) => void
}

const LEVELS = Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => MIN_LEVEL + i)

export function LevelPicker({ level, onChange }: Props) {
  return (
    <div className="levelpicker">
      <div className="levelpicker__scroll" role="radiogroup" aria-label="HAMR level">
        {LEVELS.map((l) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={l === level}
            className={`levelpicker__chip${l === level ? ' is-active' : ''}`}
            onClick={() => onChange(l)}
          >
            {l}
          </button>
        ))}
      </div>
      <p className="levelpicker__readout">
        {/* Rounding lives in the engine's display helpers. Never recompute it here. */}
        <strong>{formatLevelSpeed(level)}</strong>
        <span aria-hidden="true"> · </span>
        <strong>{formatIntervalSeconds(level)} sec</strong> / shuttle
      </p>
      <p className="levelpicker__sub">
        The real protocol runs {levelShuttleCount(level)} shuttles at Level {level}.
      </p>
    </div>
  )
}
