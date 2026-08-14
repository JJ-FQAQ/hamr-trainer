interface Props {
  label: string
  checked: boolean
  onChange: (next: boolean) => void
  description?: string
  /** When set the control is disabled and this is shown as the honest reason. */
  disabledReason?: string | null
}

export function Toggle({ label, checked, onChange, description, disabledReason }: Props) {
  const disabled = Boolean(disabledReason)
  return (
    <div className={`toggle${disabled ? ' is-disabled' : ''}`}>
      <button
        type="button"
        role="switch"
        aria-checked={disabled ? false : checked}
        aria-label={label}
        className="toggle__hit"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="toggle__text">
          <span className="toggle__label">{label}</span>
          {description && !disabled ? (
            <span className="toggle__desc">{description}</span>
          ) : null}
          {disabled ? <span className="toggle__desc toggle__desc--why">{disabledReason}</span> : null}
        </span>
        <span className={`toggle__track${checked && !disabled ? ' is-on' : ''}`} aria-hidden="true">
          <span className="toggle__knob" />
        </span>
      </button>
    </div>
  )
}
