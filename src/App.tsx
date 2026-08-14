/**
 * App.tsx — the shell.
 *
 * Navigation is plain React state, no router: five tabs, one full-screen live
 * overlay, one full-screen results screen. A field tool does not need URLs.
 *
 * The one rule that shapes the flow: `session.start()` has to run inside the
 * click that asked for it, or iOS will not unlock audio. So START creates the
 * session imperatively in the handler (see `useWorkoutSession`) and the live
 * screen simply renders whatever came back.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import './styles/screens.css'
import './styles/live.css'
import { BottomTabBar } from './components/BottomTabBar'
import { ResultsScreen } from './components/ResultsScreen'
import { BuilderPage } from './pages/BuilderPage'
import { HistoryPage } from './pages/HistoryPage'
import { PresetsPage } from './pages/PresetsPage'
import { SettingsPage } from './pages/SettingsPage'
import { TrainPage } from './pages/TrainPage'
import { LivePage } from './pages/LivePage'
import type { TabId } from './pages/tabs'
import { FULL_HAMR_SIMULATION } from './data/presets'
import type { Workout } from './engine/workoutScheduler'
import { listCustomWorkouts, listHistory, setLastWorkoutId } from './storage/localStorage'
import type { HistoryEntry } from './storage/localStorage'
import { useSessionSettings, useSettings } from './hooks/useSettings'
import { useTheme } from './hooks/useTheme'
import { useUiPrefs } from './hooks/useUiPrefs'
import { useWorkoutSession } from './hooks/useWorkoutSession'
import { buildResult } from './hooks/workoutResult'
import type { WorkoutResult } from './hooks/workoutResult'

export default function App() {
  const { settings, updateSettings, restoreDefaults } = useSettings()
  const { prefs, updatePrefs } = useUiPrefs()
  useTheme(settings.theme)

  const sessionSettings = useSessionSettings(settings, prefs)
  const live = useWorkoutSession(sessionSettings)

  const [tab, setTab] = useState<TabId>('train')
  const [customWorkouts, setCustomWorkouts] = useState<Workout[]>(() => listCustomWorkouts())
  const [history, setHistory] = useState<HistoryEntry[]>(() => listHistory())
  const [builderEditId, setBuilderEditId] = useState<string | null>(null)
  const [result, setResult] = useState<WorkoutResult | null>(null)

  const refreshWorkouts = useCallback(() => setCustomWorkouts(listCustomWorkouts()), [])
  const refreshHistory = useCallback(() => setHistory(listHistory()), [])

  const startWorkout = useCallback(
    (workout: Workout) => {
      setResult(null)
      setLastWorkoutId(workout.id)
      live.start(workout)
    },
    [live],
  )

  const finish = useCallback(
    (completed: boolean) => {
      const session = live.session
      const snapshot = session?.getSnapshot() ?? live.snapshot
      const compiled = session?.compiled
      live.stop()
      if (snapshot && compiled) setResult(buildResult(snapshot, compiled, completed))
      live.end()
    },
    [live],
  )

  // The workout ran itself out. Roll straight into the results screen.
  // Keyed on the status string alone so this fires once, not on every render.
  const status = live.snapshot?.status
  const snapshotRef = useRef(live.snapshot)
  snapshotRef.current = live.snapshot
  const sessionRef = useRef(live.session)
  sessionRef.current = live.session
  const endRef = useRef(live.end)
  endRef.current = live.end

  useEffect(() => {
    if (status !== 'complete') return
    const snapshot = snapshotRef.current
    const compiled = sessionRef.current?.compiled
    if (snapshot && compiled) setResult(buildResult(snapshot, compiled, true))
    endRef.current()
  }, [status])

  if (result) {
    return (
      <div className="app app--full">
        <ResultsScreen
          result={result}
          onDone={() => {
            refreshHistory()
            setResult(null)
            setTab('history')
          }}
          onDiscard={() => setResult(null)}
        />
      </div>
    )
  }

  if (live.session && live.snapshot) {
    return (
      <div className="app app--full">
        <LivePage
          session={live.session}
          snapshot={live.snapshot}
          isSimulation={live.workout?.id === FULL_HAMR_SIMULATION.id}
          onPause={live.pause}
          onResume={live.resume}
          onStop={() => finish(false)}
          onAdvanceManual={live.advanceManual}
          onDone={() => finish(true)}
        />
      </div>
    )
  }

  return (
    <div className="app">
      <header className="apphead">
        <h1 className="apphead__title">HAMR Trainer</h1>
        <p className="apphead__sub">20 m shuttle pacing</p>
      </header>

      <main className="appmain">
        {tab === 'train' ? (
          <TrainPage
            showFirstRun={!prefs.firstRunDismissed}
            onDismissFirstRun={() => updatePrefs({ firstRunDismissed: true })}
            onStart={startWorkout}
            onTestSound={live.testSound}
            onOpenPresets={() => setTab('presets')}
            audioSupported={live.supports.audioSession}
          />
        ) : null}

        {tab === 'presets' ? (
          <PresetsPage
            customWorkouts={customWorkouts}
            onStart={startWorkout}
            onTestSound={live.testSound}
            onEditCustom={(w) => {
              setBuilderEditId(w.id)
              setTab('builder')
            }}
            audioSupported={live.supports.audioSession}
          />
        ) : null}

        {tab === 'builder' ? (
          <BuilderPage
            customWorkouts={customWorkouts}
            refresh={refreshWorkouts}
            onStart={startWorkout}
            editId={builderEditId}
            onEditConsumed={() => setBuilderEditId(null)}
          />
        ) : null}

        {tab === 'history' ? <HistoryPage entries={history} refresh={refreshHistory} /> : null}

        {tab === 'settings' ? (
          <SettingsPage
            settings={settings}
            updateSettings={updateSettings}
            prefs={prefs}
            updatePrefs={updatePrefs}
            supports={live.supports}
            onRestoreDefaults={restoreDefaults}
            onShowFirstRun={() => {
              updatePrefs({ firstRunDismissed: false })
              setTab('train')
            }}
          />
        ) : null}
      </main>

      <BottomTabBar active={tab} onSelect={setTab} />
    </div>
  )
}
