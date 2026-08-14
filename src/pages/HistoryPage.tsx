import { useRef, useState } from 'react'
import { SafetyNotice } from '../components/SafetyNotice'
import { formatDistance, formatDuration } from '../engine/hamrTiming'
import {
  clearHistory,
  deleteHistoryEntry,
  exportAllJson,
  historyStats,
  importAll,
} from '../storage/localStorage'
import type { HistoryEntry } from '../storage/localStorage'

interface Props {
  entries: HistoryEntry[]
  refresh: () => void
}

const LEGS_LABEL: Record<string, string> = {
  fresh: 'Fresh',
  normal: 'Normal',
  heavy: 'Heavy',
  dead: 'Pain',
}

function turnLabel(value: number | undefined): string | null {
  if (value === undefined) return null
  if (value >= 4) return 'Good turns'
  if (value >= 2) return 'Okay turns'
  return 'Poor turns'
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Unknown date'
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function HistoryPage({ entries, refresh }: Props) {
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const stats = historyStats(entries)

  function exportJson() {
    try {
      const blob = new Blob([exportAllJson()], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `hamr-trainer-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMessage('Exported.')
    } catch {
      setMessage('Export failed — this browser blocked the download.')
    }
  }

  function importFile(file: File) {
    const reader = new FileReader()
    reader.onload = () => {
      const result = importAll(String(reader.result ?? ''), true)
      if (!result.ok) {
        setMessage(`Import failed: ${result.error ?? 'unreadable file'}`)
        return
      }
      setMessage(
        `Imported ${result.importedHistory} sessions and ${result.importedWorkouts} workouts` +
          (result.skipped > 0 ? `, skipped ${result.skipped} duplicates.` : '.'),
      )
      refresh()
    }
    reader.onerror = () => setMessage('Import failed: could not read that file.')
    reader.readAsText(file)
  }

  return (
    <div className="page">
      <div className="statsrow">
        <div className="statbox">
          <span className="statbox__label">Sessions</span>
          <span className="statbox__value">{stats.sessionCount}</span>
        </div>
        <div className="statbox">
          <span className="statbox__label">Distance</span>
          <span className="statbox__value">{formatDistance(stats.totalMeters)}</span>
        </div>
        <div className="statbox">
          <span className="statbox__label">Best level</span>
          <span className="statbox__value">
            {stats.highestLevel ? `L${stats.highestLevel}` : '—'}
          </span>
        </div>
      </div>

      <div className="addrow">
        <button type="button" className="btn btn--ghost" onClick={exportJson}>
          Export JSON
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => fileRef.current?.click()}>
          Import JSON
        </button>
        <input
          ref={fileRef}
          className="visually-hidden"
          type="file"
          accept="application/json,.json"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) importFile(file)
            e.target.value = ''
          }}
        />
        <button
          type="button"
          className="btn btn--ghost btn--danger-text"
          disabled={entries.length === 0}
          onClick={() => {
            if (!window.confirm('Delete every saved session? This cannot be undone.')) return
            clearHistory()
            setMessage('History cleared.')
            refresh()
          }}
        >
          Clear all
        </button>
      </div>

      {message ? <p className="hint">{message}</p> : null}

      <h2 className="page__h2">Sessions</h2>
      {entries.length === 0 ? (
        <p className="empty">No sessions yet. Finish a workout and it lands here.</p>
      ) : (
        <ul className="histlist">
          {entries.map((e) => (
            <li className="histrow" key={e.id}>
              <div className="histrow__top">
                <span className="histrow__date">{formatDate(e.date)}</span>
                <span className={`pill${e.completed ? ' pill--ok' : ''}`}>
                  {e.completed ? 'Completed' : 'Stopped early'}
                </span>
              </div>
              <h3 className="histrow__name">{e.workoutName}</h3>
              <p className="histrow__stats">
                {formatDuration(e.durationMs)} · {e.totalShuttles} shuttles ·{' '}
                {formatDistance(e.totalMeters)}
                {e.levelsTrained.length > 0 ? ` · L${e.levelsTrained.join(', L')}` : ''}
              </p>
              <p className="histrow__tags">
                {e.rpe !== undefined ? <span className="tag">RPE {e.rpe}</span> : null}
                {turnLabel(e.turnQuality) ? <span className="tag">{turnLabel(e.turnQuality)}</span> : null}
                {e.legs ? <span className="tag">{LEGS_LABEL[e.legs] ?? e.legs}</span> : null}
              </p>
              {e.notes ? <p className="histrow__notes">{e.notes}</p> : null}
              <button
                type="button"
                className="btn btn--ghost btn--danger-text btn--small"
                onClick={() => {
                  if (!window.confirm('Delete this session?')) return
                  deleteHistoryEntry(e.id)
                  refresh()
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}

      <SafetyNotice />
    </div>
  )
}
