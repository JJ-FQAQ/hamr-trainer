import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { L5_L6_BRIDGE } from '../data/presets'
import { restStep, shuttlesStep } from '../engine/workoutScheduler'
import {
  DEFAULT_SETTINGS,
  LEGACY_UI_PREFS_KEY,
  STORAGE_KEYS,
  STORAGE_PREFIX,
  addHistoryEntry,
  clearAll,
  clearHistory,
  createCustomWorkout,
  deleteCustomWorkout,
  deleteHistoryEntry,
  duplicateWorkout,
  exportAll,
  exportAllJson,
  getCustomWorkout,
  historyStats,
  importAll,
  isStorageAvailable,
  listCustomWorkouts,
  listHistory,
  loadSettings,
  renameCustomWorkout,
  resetSettings,
  resetStorageBackend,
  saveSettings,
  setStorageBackend,
  updateCustomWorkout,
  updateHistoryEntry,
} from '../storage/localStorage'
import { MemoryStorage } from './fakeClock'

let store: MemoryStorage

beforeEach(() => {
  store = new MemoryStorage()
  setStorageBackend(store)
})

afterEach(() => {
  resetStorageBackend()
})

describe('namespacing and availability', () => {
  it('prefixes every key with hamr.', () => {
    saveSettings({ volume: 0.5 })
    createCustomWorkout({ name: 'w', steps: [shuttlesStep(5, 4)] })
    addHistoryEntry({
      workoutName: 'w',
      durationMs: 1,
      totalShuttles: 1,
      totalMeters: 20,
      levelsTrained: [5],
      completed: true,
    })
    expect(store.keys().every((k) => k.startsWith(STORAGE_PREFIX))).toBe(true)
    expect(Object.values(STORAGE_KEYS).every((k) => k.startsWith('hamr.'))).toBe(true)
  })

  it('reports availability', () => {
    expect(isStorageAvailable()).toBe(true)
    setStorageBackend(null)
    expect(isStorageAvailable()).toBe(false)
  })
})

describe('degrading without storage', () => {
  beforeEach(() => setStorageBackend(null))

  it('reads defaults and never throws when storage is missing', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
    expect(listCustomWorkouts()).toEqual([])
    expect(listHistory()).toEqual([])
    expect(() => saveSettings({ volume: 0.2 })).not.toThrow()
    expect(() => clearAll()).not.toThrow()
    expect(() => deleteCustomWorkout('nope')).not.toThrow()
    expect(exportAll().customWorkouts).toEqual([])
  })
})

describe('surviving corrupt data', () => {
  it('falls back to defaults on unparseable JSON', () => {
    store.setItem(STORAGE_KEYS.settings, '{not json at all')
    store.setItem(STORAGE_KEYS.customWorkouts, '<<<<<<< HEAD')
    store.setItem(STORAGE_KEYS.history, 'null')
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
    expect(listCustomWorkouts()).toEqual([])
    expect(listHistory()).toEqual([])
  })

  it('falls back when the JSON parses but has the wrong shape', () => {
    store.setItem(STORAGE_KEYS.settings, '"a string"')
    store.setItem(STORAGE_KEYS.customWorkouts, '{"not":"an array"}')
    store.setItem(STORAGE_KEYS.history, '42')
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
    expect(listCustomWorkouts()).toEqual([])
    expect(listHistory()).toEqual([])
  })

  it('keeps the good records and drops only the broken ones', () => {
    store.setItem(
      STORAGE_KEYS.customWorkouts,
      JSON.stringify([
        { id: 'ok', name: 'Good', steps: [{ type: 'shuttles', level: 5, count: 4 }] },
        { id: 'bad-level', name: 'Bad', steps: [{ type: 'shuttles', level: 99, count: 4 }] },
        { name: 'no id', steps: [] },
        null,
        'garbage',
      ]),
    )
    const workouts = listCustomWorkouts()
    expect(workouts).toHaveLength(1)
    expect(workouts[0].id).toBe('ok')
  })

  it('clamps out-of-range settings instead of trusting them', () => {
    store.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify({ volume: 99, countdownSeconds: -4, theme: 'neon', units: 'furlongs' }),
    )
    const settings = loadSettings()
    expect(settings.volume).toBe(1)
    expect(settings.countdownSeconds).toBe(0)
    expect(settings.theme).toBe(DEFAULT_SETTINGS.theme)
    expect(settings.units).toBe(DEFAULT_SETTINGS.units)
  })
})

describe('settings', () => {
  it('round-trips a partial patch over the defaults', () => {
    const saved = saveSettings({ volume: 0.42, beepEnabled: false })
    expect(saved.volume).toBe(0.42)
    expect(saved.beepEnabled).toBe(false)
    expect(saved.voiceCuesEnabled).toBe(DEFAULT_SETTINGS.voiceCuesEnabled)
    expect(loadSettings()).toEqual(saved)

    saveSettings({ theme: 'light' })
    expect(loadSettings().volume).toBe(0.42) // earlier patch survives
    expect(loadSettings().theme).toBe('light')

    expect(resetSettings()).toEqual(DEFAULT_SETTINGS)
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('persists the three cue toggles like any other setting', () => {
    const saved = saveSettings({
      levelAnnouncementEnabled: false,
      restWarning30Enabled: false,
      restWarning10Enabled: true,
    })
    expect(saved.levelAnnouncementEnabled).toBe(false)
    expect(saved.restWarning30Enabled).toBe(false)
    expect(saved.restWarning10Enabled).toBe(true)
    expect(loadSettings()).toEqual(saved)
  })

  it('defaults every cue toggle to on, and the halfway tick to off', () => {
    expect(DEFAULT_SETTINGS.levelAnnouncementEnabled).toBe(true)
    expect(DEFAULT_SETTINGS.restWarning30Enabled).toBe(true)
    expect(DEFAULT_SETTINGS.restWarning10Enabled).toBe(true)
    expect(DEFAULT_SETTINGS.halfwayCueEnabled).toBe(false)
  })
})

/**
 * The three cue toggles used to live in `hamr.uiPrefs`. Anyone upgrading has
 * their answers in that blob and nowhere else, so a load that ignored it would
 * quietly switch a warning the user had turned OFF back ON.
 */
describe('migrating the cue toggles out of hamr.uiPrefs', () => {
  it('adopts the legacy answers when the settings blob has none', () => {
    store.setItem(
      LEGACY_UI_PREFS_KEY,
      JSON.stringify({
        levelAnnouncementEnabled: false,
        restWarning30Enabled: false,
        restWarning10Enabled: true,
        firstRunDismissed: true,
      }),
    )
    store.setItem(STORAGE_KEYS.settings, JSON.stringify({ volume: 0.5 }))

    const settings = loadSettings()
    expect(settings.levelAnnouncementEnabled).toBe(false)
    expect(settings.restWarning30Enabled).toBe(false)
    expect(settings.restWarning10Enabled).toBe(true)
    expect(settings.volume).toBe(0.5) // unrelated settings survive

    // Written through, so the legacy blob is read exactly once.
    const stored = JSON.parse(store.getItem(STORAGE_KEYS.settings) as string)
    expect(stored.restWarning30Enabled).toBe(false)
  })

  it('never overrides an answer the settings blob already has', () => {
    store.setItem(LEGACY_UI_PREFS_KEY, JSON.stringify({ restWarning30Enabled: false }))
    store.setItem(STORAGE_KEYS.settings, JSON.stringify({ restWarning30Enabled: true }))

    expect(loadSettings().restWarning30Enabled).toBe(true)
  })

  it('falls back to the defaults when there is no legacy blob', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('ignores a corrupt legacy blob instead of throwing', () => {
    store.setItem(LEGACY_UI_PREFS_KEY, '{not json')
    expect(() => loadSettings()).not.toThrow()
    expect(loadSettings().restWarning30Enabled).toBe(true)
  })
})

describe('custom workouts', () => {
  it('creates, reads, renames, edits, duplicates and deletes', () => {
    const created = createCustomWorkout({
      name: 'My Bridge',
      description: 'mine',
      steps: [shuttlesStep(5, 6), restStep(60_000), shuttlesStep(6, 2)],
    })
    expect(created.id).toBeTruthy()
    expect(created.builtIn).toBe(false)
    expect(listCustomWorkouts()).toHaveLength(1)
    expect(getCustomWorkout(created.id)?.name).toBe('My Bridge')

    expect(renameCustomWorkout(created.id, 'Renamed')?.name).toBe('Renamed')
    expect(getCustomWorkout(created.id)?.name).toBe('Renamed')

    const edited = updateCustomWorkout(created.id, { steps: [shuttlesStep(6, 10)] })
    expect(edited?.steps).toHaveLength(1)
    expect(getCustomWorkout(created.id)?.steps[0]).toEqual(shuttlesStep(6, 10))

    const copy = duplicateWorkout(getCustomWorkout(created.id)!)
    expect(copy.id).not.toBe(created.id)
    expect(copy.name).toBe('Renamed (copy)')
    expect(listCustomWorkouts()).toHaveLength(2)

    expect(deleteCustomWorkout(created.id)).toBe(true)
    expect(deleteCustomWorkout(created.id)).toBe(false)
    expect(listCustomWorkouts()).toHaveLength(1)
  })

  it('duplicates a built-in into an editable copy without touching the original', () => {
    const copy = duplicateWorkout(L5_L6_BRIDGE, 'Bridge v2')
    expect(copy.builtIn).toBe(false)
    expect(copy.name).toBe('Bridge v2')
    expect(copy.steps).toEqual(L5_L6_BRIDGE.steps)
    expect(copy.steps).not.toBe(L5_L6_BRIDGE.steps)

    copy.steps.push(shuttlesStep(6, 99))
    expect(L5_L6_BRIDGE.steps).toHaveLength(8)
    expect(L5_L6_BRIDGE.builtIn).toBe(true)
  })

  it('returns null when editing something that is not there', () => {
    expect(updateCustomWorkout('ghost', { name: 'x' })).toBeNull()
    expect(renameCustomWorkout('ghost', 'x')).toBeNull()
  })
})

describe('history', () => {
  const session = (name: string, date: string, shuttles: number) => ({
    workoutName: name,
    date,
    durationMs: 300_000,
    totalShuttles: shuttles,
    totalMeters: shuttles * 20,
    levelsTrained: [5, 6],
    rpe: 8,
    turnQuality: 3,
    legs: 'heavy' as const,
    notes: 'legs cooked on round 3',
    completed: true,
  })

  it('logs sessions newest-first with all the fields', () => {
    addHistoryEntry(session('A', '2026-08-01T10:00:00.000Z', 24))
    const b = addHistoryEntry(session('B', '2026-08-11T10:00:00.000Z', 16))
    addHistoryEntry(session('C', '2026-08-05T10:00:00.000Z', 12))

    const all = listHistory()
    expect(all.map((e) => e.workoutName)).toEqual(['B', 'C', 'A'])
    expect(all[0].id).toBe(b.id)
    expect(all[0].rpe).toBe(8)
    expect(all[0].turnQuality).toBe(3)
    expect(all[0].legs).toBe('heavy')
    expect(all[0].notes).toBe('legs cooked on round 3')
    expect(all[0].levelsTrained).toEqual([5, 6])
    expect(all[0].completed).toBe(true)
  })

  it('updates, deletes and clears', () => {
    const a = addHistoryEntry(session('A', '2026-08-01T10:00:00.000Z', 24))
    expect(updateHistoryEntry(a.id, { rpe: 5, notes: 'felt better' })?.rpe).toBe(5)
    expect(listHistory()[0].notes).toBe('felt better')
    expect(updateHistoryEntry('ghost', { rpe: 1 })).toBeNull()

    expect(deleteHistoryEntry(a.id)).toBe(true)
    expect(listHistory()).toHaveLength(0)

    addHistoryEntry(session('B', '2026-08-02T10:00:00.000Z', 8))
    clearHistory()
    expect(listHistory()).toHaveLength(0)
  })

  it('clamps rpe and turn quality read back from storage', () => {
    store.setItem(
      STORAGE_KEYS.history,
      JSON.stringify([
        { id: 'x', date: '2026-08-01T00:00:00.000Z', rpe: 47, turnQuality: 0, legs: 'noodles' },
      ]),
    )
    const entry = listHistory()[0]
    expect(entry.rpe).toBe(10)
    expect(entry.turnQuality).toBe(1)
    expect(entry.legs).toBeUndefined()
    expect(entry.workoutName).toBe('Unknown workout')
    expect(entry.completed).toBe(false)
  })

  it('aggregates totals', () => {
    addHistoryEntry(session('A', '2026-08-01T10:00:00.000Z', 24))
    addHistoryEntry(session('B', '2026-08-02T10:00:00.000Z', 16))
    const stats = historyStats()
    expect(stats.sessionCount).toBe(2)
    expect(stats.totalShuttles).toBe(40)
    expect(stats.totalMeters).toBe(800)
    expect(stats.highestLevel).toBe(6)
    expect(stats.lastSessionDate).toBe('2026-08-02T10:00:00.000Z')
  })
})

describe('export / import / clear-all', () => {
  function seed() {
    saveSettings({ volume: 0.33, theme: 'light' })
    createCustomWorkout({ name: 'Mine', steps: [shuttlesStep(5, 6)] })
    addHistoryEntry({
      workoutName: 'Mine',
      date: '2026-08-09T12:00:00.000Z',
      durationMs: 60_000,
      totalShuttles: 6,
      totalMeters: 120,
      levelsTrained: [5],
      completed: true,
    })
  }

  it('exports everything as JSON and restores it into an empty store', () => {
    seed()
    const json = exportAllJson()
    expect(JSON.parse(json).app).toBe('hamr-trainer')

    clearAll()
    expect(listCustomWorkouts()).toEqual([])
    expect(listHistory()).toEqual([])
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)

    const result = importAll(json)
    expect(result.ok).toBe(true)
    expect(result.importedWorkouts).toBe(1)
    expect(result.importedHistory).toBe(1)
    expect(listCustomWorkouts()[0].name).toBe('Mine')
    expect(listHistory()[0].totalShuttles).toBe(6)
    expect(loadSettings().volume).toBe(0.33)
    expect(loadSettings().theme).toBe('light')
  })

  it('merges without duplicating ids, and skips junk records', () => {
    seed()
    const backup = exportAll()
    const before = listCustomWorkouts().length

    const result = importAll(backup) // same ids again
    expect(result.ok).toBe(true)
    expect(result.importedWorkouts).toBe(0)
    expect(result.skipped).toBeGreaterThan(0)
    expect(listCustomWorkouts()).toHaveLength(before)

    const withJunk = {
      ...backup,
      customWorkouts: [
        { id: 'new-one', name: 'New', steps: [{ type: 'shuttles', level: 5, count: 2 }] },
        { id: 'broken', name: 'Broken', steps: [{ type: 'shuttles', level: 77, count: 2 }] },
      ],
    }
    const second = importAll(withJunk)
    expect(second.importedWorkouts).toBe(1)
    expect(listCustomWorkouts().map((w) => w.id)).toContain('new-one')
    expect(listCustomWorkouts().map((w) => w.id)).not.toContain('broken')
  })

  it('rejects malformed or foreign backups without throwing', () => {
    seed()
    expect(importAll('{{{').ok).toBe(false)
    expect(importAll('"just a string"').ok).toBe(false)
    expect(importAll(JSON.stringify({ app: 'some-other-app' })).ok).toBe(false)
    // nothing was destroyed by the failed imports
    expect(listCustomWorkouts()).toHaveLength(1)
    expect(listHistory()).toHaveLength(1)
  })

  it('clears every hamr key and leaves foreign keys alone', () => {
    seed()
    store.setItem('someoneElse.data', 'keep me')
    clearAll()
    expect(store.getItem('someoneElse.data')).toBe('keep me')
    expect(store.keys().filter((k) => k.startsWith(STORAGE_PREFIX))).toEqual([])
  })
})
