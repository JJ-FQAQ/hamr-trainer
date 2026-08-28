import { SafetyNotice } from '../components/SafetyNotice'
import { Toggle } from '../components/Toggle'
import { unsupportedReason } from '../hooks/capabilities'
import { USING_MOCK_SESSION } from '../hooks/sessionFactory'
import type { SessionSupports } from '../hooks/sessionContract'
import type { Settings } from '../storage/localStorage'

interface Props {
  settings: Settings
  updateSettings: (patch: Partial<Settings>) => void
  supports: SessionSupports
  onRestoreDefaults: () => void
  onShowFirstRun: () => void
}

export function SettingsPage({
  settings,
  updateSettings,
  supports,
  onRestoreDefaults,
  onShowFirstRun,
}: Props) {
  const audioWhy = unsupportedReason(supports, 'audioSession')
  const speechWhy = unsupportedReason(supports, 'speech')
  const wakeWhy = unsupportedReason(supports, 'wakeLock')

  return (
    <div className="page">
      <h2 className="page__h2">Sound</h2>

      <div className={`field field--block${audioWhy ? ' is-disabled' : ''}`}>
        <span className="field__label">
          Volume <strong>{Math.round(settings.volume * 100)}%</strong>
        </span>
        <input
          className="range"
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.round(settings.volume * 100)}
          disabled={Boolean(audioWhy)}
          onChange={(e) => updateSettings({ volume: Number(e.target.value) / 100 })}
        />
        {audioWhy ? <span className="hint hint--warn">{audioWhy}</span> : null}
        <span className="hint">
          This is the app&apos;s own level. The phone&apos;s hardware volume still has to be up.
        </span>
      </div>

      <Toggle
        label="Beep"
        checked={settings.beepEnabled}
        disabledReason={audioWhy}
        onChange={(v) => updateSettings({ beepEnabled: v })}
        description="The pace beep itself."
      />
      <Toggle
        label="Countdown before start"
        checked={settings.countdownSeconds > 0}
        disabledReason={audioWhy}
        onChange={(v) => updateSettings({ countdownSeconds: v ? 3 : 0 })}
        description="3, 2, 1, GO before the first shuttle."
      />
      <Toggle
        label="Voice cues"
        checked={settings.voiceCuesEnabled}
        disabledReason={speechWhy}
        onChange={(v) => updateSettings({ voiceCuesEnabled: v })}
      />
      <Toggle
        label="Announce level changes"
        checked={settings.levelAnnouncementEnabled}
        disabledReason={speechWhy}
        onChange={(v) => updateSettings({ levelAnnouncementEnabled: v })}
        description='Says "Level 6" when the pace steps up. The level-change tone plays either way.'
      />
      <Toggle
        label="30 second rest warning"
        checked={settings.restWarning30Enabled}
        disabledReason={audioWhy}
        onChange={(v) => updateSettings({ restWarning30Enabled: v })}
        description="The last five seconds and GO always sound."
      />
      <Toggle
        label="10 second rest warning"
        checked={settings.restWarning10Enabled}
        disabledReason={audioWhy}
        onChange={(v) => updateSettings({ restWarning10Enabled: v })}
      />
      <Toggle
        label="Halfway tick"
        checked={settings.halfwayCueEnabled}
        disabledReason={audioWhy}
        onChange={(v) => updateSettings({ halfwayCueEnabled: v })}
        description="Soft tick between beeps: you should be at the 10 m mark. Applies to the next workout you start."
      />

      <h2 className="page__h2">Screen</h2>

      <div className="field field--block">
        <span className="field__label">Theme</span>
        <div className="segmented" role="radiogroup" aria-label="Theme">
          {(['dark', 'system'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={settings.theme === t}
              className={`segmented__btn${settings.theme === t ? ' is-active' : ''}`}
              onClick={() => updateSettings({ theme: t })}
            >
              {t === 'dark' ? 'Dark' : 'System'}
            </button>
          ))}
        </div>
        {settings.theme === 'light' ? (
          <span className="hint">Currently set to Light from a previous version.</span>
        ) : null}
      </div>

      <Toggle
        label="Keep screen awake"
        checked={settings.keepScreenAwake}
        disabledReason={wakeWhy}
        onChange={(v) => updateSettings({ keepScreenAwake: v })}
        description="Holds a screen wake lock while a workout runs."
      />

      {/* Haptics is hidden, not disabled, when the device cannot vibrate —
          iPhone Safari has no navigator.vibrate, and a dead switch is a lie. */}
      {supports.vibrate ? (
        <Toggle
          label="Haptics"
          checked={settings.vibrationEnabled}
          onChange={(v) => updateSettings({ vibrationEnabled: v })}
          description="Buzz on each beep."
        />
      ) : null}

      <h2 className="page__h2 page__h2--ver">
        About
        {/* Build number = commit count, stamped by vite.config.ts at build time.
            Absolutely positioned so it adds no height and moves nothing on the
            page. "#—" when git was unreadable at build; never 0, never a guess. */}
        <span
          className="build-ver"
          title={
            typeof __BUILD_COMMITS__ === 'number'
              ? 'commit count of the build this app was compiled from (git rev-list --count HEAD)'
              : 'build number unavailable — git could not be read when this bundle was built'
          }
        >
          {typeof __BUILD_COMMITS__ === 'number' ? `#${__BUILD_COMMITS__}` : '#—'}
        </span>
      </h2>
      <p className="hint">
        For best timing reliability, keep HAMR Trainer open and the screen on during your workout.
        iOS throttles background tabs, so a phone that sleeps or switches apps can miss beeps.
      </p>
      {USING_MOCK_SESSION ? (
        <p className="hint hint--warn">
          Audio engine: placeholder. Sound and wake lock are stand-ins until the real engine is
          wired in.
        </p>
      ) : null}

      <div className="addrow">
        <button type="button" className="btn btn--ghost" onClick={onShowFirstRun}>
          Show setup steps
        </button>
        <button type="button" className="btn btn--ghost btn--danger-text" onClick={onRestoreDefaults}>
          Restore defaults
        </button>
      </div>

      <SafetyNotice />
    </div>
  )
}
