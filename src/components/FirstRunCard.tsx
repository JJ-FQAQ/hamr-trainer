interface Props {
  onDismiss: () => void
}

const STEPS = [
  'Measure exactly 20 meters. Mark both lines.',
  "Put the phone where you'll hear it, near a line.",
  'Turn the volume up. All the way.',
  'Pick a workout.',
  'Test sound.',
  'Start.',
  'Reach the far line at each beep.',
]

export function FirstRunCard({ onDismiss }: Props) {
  return (
    <section className="firstrun" aria-labelledby="firstrun-title">
      <h2 id="firstrun-title" className="firstrun__title">
        How to use this
      </h2>
      <ol className="firstrun__list">
        {STEPS.map((text, i) => (
          <li key={text}>
            <span className="firstrun__num">{i + 1}</span>
            {text}
          </li>
        ))}
      </ol>
      <p className="firstrun__warn">
        Do not sprint ahead of the beep. Match the required pace.
      </p>
      <button type="button" className="btn btn--ghost firstrun__dismiss" onClick={onDismiss}>
        Got it
      </button>
    </section>
  )
}
