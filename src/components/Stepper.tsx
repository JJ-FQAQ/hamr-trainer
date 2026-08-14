interface Props {
  label: string
  value: number
  min: number
  max: number
  step?: number
  /** Rendered instead of the raw number, e.g. "2:00". */
  format?: (value: number) => string
  hint?: string
  onChange: (value: number) => void
}

export function Stepper({ label, value, min, max, step = 1, format, hint, onChange }: Props) {
  const clamp = (v: number) => Math.min(max, Math.max(min, v))
  return (
    <div className="stepper">
      <div className="stepper__head">
        <span className="stepper__label">{label}</span>
        {hint ? <span className="stepper__hint">{hint}</span> : null}
      </div>
      <div className="stepper__row">
        <button
          type="button"
          className="stepper__btn"
          aria-label={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => onChange(clamp(value - step))}
        >
          −
        </button>
        <output className="stepper__value">{format ? format(value) : value}</output>
        <button
          type="button"
          className="stepper__btn"
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => onChange(clamp(value + step))}
        >
          +
        </button>
      </div>
    </div>
  )
}

export function formatMmSs(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
