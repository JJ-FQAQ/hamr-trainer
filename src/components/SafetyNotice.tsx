import { useState } from 'react'

/**
 * Findable, not shouty. Collapsed by default so it does not eat the screen,
 * but present on every page footer so it is never more than one tap away.
 */
export function SafetyNotice() {
  const [open, setOpen] = useState(false)
  return (
    <section className="safety">
      <button
        type="button"
        className="safety__toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        Safety &amp; disclaimer
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      {open ? (
        <div className="safety__body">
          <p>
            <strong>Stop immediately</strong> if you feel chest pain, dizziness, faintness, sharp
            pain, or shortness of breath that is unusual or severe for you. This app is not a
            medical device and gives no medical advice.
          </p>
          <p>
            For best timing reliability, keep HAMR Trainer open and the screen on during your
            workout. Browsers throttle background tabs on iOS, so a backgrounded phone can miss
            beeps.
          </p>
          <p className="safety__disclaimer">
            Unofficial training tool. Not affiliated with or endorsed by the U.S. Air Force or
            Department of Defense.
          </p>
        </div>
      ) : null}
    </section>
  )
}
