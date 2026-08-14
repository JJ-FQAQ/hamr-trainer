/**
 * localStorage.ts — typed, namespaced, defensive persistence.
 *
 * Three rules this module enforces so the rest of the app never has to:
 *
 * 1. NOTHING runs at import time. `localStorage` is touched lazily inside
 *    functions and wrapped in try/catch, because it does not exist under SSR or
 *    in a plain node/vitest process, and because Safari THROWS on access in
 *    private browsing and when the quota is blown. A module-level
 *    `const raw = localStorage.getItem(...)` would take the whole app down on
 *    an iPhone in private mode.
 * 2. Every read survives garbage. Corrupt JSON, a hand-edited value, a half-
 *    written record from a killed tab — all of it falls back to the default
 *    instead of throwing. A training log is not worth a white screen.
 * 3. Every key is namespaced `hamr.` so the app never collides with anything
 *    else on the origin.
 */

import type { Workout } from '../engine/workoutScheduler'
import { validateWorkout } from '../engine/workoutScheduler'

export const STORAGE_PREFIX = 'hamr.'
export const SCHEMA_VERSION = 1

export const STORAGE_KEYS = {
  schemaVersion: `${STORAGE_PREFIX}schemaVersion`,
  settings: `${STORAGE_PREFIX}settings`,
  customWorkouts: `${STORAGE_PREFIX}customWorkouts`,
  history: `${STORAGE_PREFIX}history`,
  lastWorkoutId: `${STORAGE_PREFIX}lastWorkoutId`,
} as const

/**
 * Where the three cue toggles used to live, before they were folded into
 * `Settings`. Read once, on the first load that finds them missing from the
 * settings blob, so a user who had switched one OFF does not silently get it
 * back ON. Never written to again.
 */
export const LEGACY_UI_PREFS_KEY = `${STORAGE_PREFIX}uiPrefs`

/* ----------------------------------------------------------------- backend */

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

let backendOverride: StorageLike | null = null
let backendOverrideSet = false

/** Inject a fake store (tests) or force "no storage" by passing null. */
export function setStorageBackend(backend: StorageLike | null): void {
  backendOverride = backend
  backendOverrideSet = true
}

export function resetStorageBackend(): void {
  backendOverride = null
  backendOverrideSet = false
}

/** Never throws. Returns null when storage is unavailable or blocked. */
export function getStorage(): StorageLike | null {
  if (backendOverrideSet) return backendOverride
  try {
    if (typeof globalThis === 'undefined') return null
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage
    if (!ls) return null
    return ls
  } catch {
    return null
  }
}

export function isStorageAvailable(): boolean {
  const store = getStorage()
  if (!store) return false
  try {
    const probe = `${STORAGE_PREFIX}__probe__`
    store.setItem(probe, '1')
    store.removeItem(probe)
    return true
  } catch {
    return false
  }
}

function readJson<T>(key: string, fallback: T): T {
  const store = getStorage()
  if (!store) return fallback
  try {
    const raw = store.getItem(key)
    if (raw === null || raw === undefined || raw === '') return fallback
    const parsed = JSON.parse(raw) as unknown
    if (parsed === null || parsed === undefined) return fallback
    return parsed as T
  } catch {
    return fallback // corrupt JSON, blocked storage, anything — take the default
  }
}

function writeJson(key: string, value: unknown): boolean {
  const store = getStorage()
  if (!store) return false
  try {
    store.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false // quota exceeded / private mode: degrade, never crash
  }
}

function removeKey(key: string): void {
  const store = getStorage()
  if (!store) return
  try {
    store.removeItem(key)
  } catch {
    /* ignore */
  }
}

/** UUID when available, otherwise a good-enough unique id. Never throws. */
export function generateId(prefix = 'id'): string {
  try {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
    if (c && typeof c.randomUUID === 'function') return `${prefix}_${c.randomUUID()}`
  } catch {
    /* fall through */
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

/* ---------------------------------------------------------------- settings */

/**
 * EVERY field here must have a consumer in `src/engine/` or `src/audio/`, and a
 * test that fails if that consumer stops reading it. A persisted flag with no
 * reader is a switch that lies to the user, and three of them shipped that way
 * once already (`levelAnnouncementEnabled`, `restWarning30Enabled`,
 * `restWarning10Enabled` lived in a separate `hamr.uiPrefs` blob, were merged
 * into the object handed to `createWorkoutSession`, and were read by nothing —
 * the compiler could not see it because they were extra properties on a value,
 * not on an object literal). They are first-class `Settings` fields now
 * precisely so that dropping a consumer is a type error rather than silence.
 */
export interface Settings {
  /** 0..1 master gain for the beep. */
  volume: number
  beepEnabled: boolean
  voiceCuesEnabled: boolean
  /** Gates ONLY the spoken "Level 6"; the level-change tone always plays. */
  levelAnnouncementEnabled: boolean
  /** Gates the 30-s rest warning tone. 5-4-3-2-1 and GO are never gated. */
  restWarning30Enabled: boolean
  /** Gates the 10-s rest warning tone. 5-4-3-2-1 and GO are never gated. */
  restWarning10Enabled: boolean
  vibrationEnabled: boolean
  /** Ticks before GO. */
  countdownSeconds: number
  /**
   * Extra tick at the midpoint between two shuttle beeps — the moment you
   * should be level with the 10 m mark. Compiled into the timeline, so it
   * applies to the NEXT workout started, not to one already running.
   */
  halfwayCueEnabled: boolean
  keepScreenAwake: boolean
  theme: 'dark' | 'light' | 'system'
  /**
   * NOT CONSUMED. Stored and clamped, but `formatDistance()` is unconditionally
   * metric and takes no units argument, so switching this changes nothing. It is
   * kept (rather than dropped from exported backups) but has no control on the
   * Settings screen, so nobody is being shown a switch that lies. Honouring it
   * means threading units through `formatDistance` and all five readouts.
   */
  units: 'metric' | 'imperial'
  /**
   * NOT CONSUMED. The app reads and writes the standalone `hamr.lastWorkoutId`
   * key (`getLastWorkoutId` / `setLastWorkoutId`) and never this field. Kept for
   * backup compatibility; it is the standalone key that is authoritative.
   */
  lastWorkoutId: string | null
}

export const DEFAULT_SETTINGS: Settings = {
  volume: 0.8,
  beepEnabled: true,
  voiceCuesEnabled: true,
  levelAnnouncementEnabled: true,
  restWarning30Enabled: true,
  restWarning10Enabled: true,
  vibrationEnabled: true,
  countdownSeconds: 3,
  halfwayCueEnabled: false,
  keepScreenAwake: true,
  theme: 'dark',
  units: 'metric',
  lastWorkoutId: null,
}

function coerceSettings(input: unknown): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS }
  if (!input || typeof input !== 'object') return out
  const raw = input as Record<string, unknown>

  if (typeof raw.volume === 'number' && Number.isFinite(raw.volume)) {
    out.volume = Math.min(1, Math.max(0, raw.volume))
  }
  if (typeof raw.beepEnabled === 'boolean') out.beepEnabled = raw.beepEnabled
  if (typeof raw.voiceCuesEnabled === 'boolean') out.voiceCuesEnabled = raw.voiceCuesEnabled
  if (typeof raw.levelAnnouncementEnabled === 'boolean') {
    out.levelAnnouncementEnabled = raw.levelAnnouncementEnabled
  }
  if (typeof raw.restWarning30Enabled === 'boolean') {
    out.restWarning30Enabled = raw.restWarning30Enabled
  }
  if (typeof raw.restWarning10Enabled === 'boolean') {
    out.restWarning10Enabled = raw.restWarning10Enabled
  }
  if (typeof raw.vibrationEnabled === 'boolean') out.vibrationEnabled = raw.vibrationEnabled
  if (typeof raw.countdownSeconds === 'number' && Number.isFinite(raw.countdownSeconds)) {
    out.countdownSeconds = Math.min(10, Math.max(0, Math.round(raw.countdownSeconds)))
  }
  if (typeof raw.halfwayCueEnabled === 'boolean') out.halfwayCueEnabled = raw.halfwayCueEnabled
  if (typeof raw.keepScreenAwake === 'boolean') out.keepScreenAwake = raw.keepScreenAwake
  if (raw.theme === 'dark' || raw.theme === 'light' || raw.theme === 'system') {
    out.theme = raw.theme
  }
  if (raw.units === 'metric' || raw.units === 'imperial') out.units = raw.units
  if (typeof raw.lastWorkoutId === 'string') out.lastWorkoutId = raw.lastWorkoutId
  return out
}

const MIGRATED_CUE_KEYS = [
  'levelAnnouncementEnabled',
  'restWarning30Enabled',
  'restWarning10Enabled',
] as const

/**
 * Pull the three cue toggles out of the old `hamr.uiPrefs` blob, but only for
 * the keys the settings blob does not already carry. Returns null when there is
 * nothing to migrate, which is the case for every load after the first.
 */
function legacyCueToggles(stored: unknown): Record<string, boolean> | null {
  const raw = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : null
  const missing = MIGRATED_CUE_KEYS.filter((key) => typeof raw?.[key] !== 'boolean')
  if (missing.length === 0) return null

  const legacy = readJson<unknown>(LEGACY_UI_PREFS_KEY, null)
  if (!legacy || typeof legacy !== 'object') return null
  const legacyRaw = legacy as Record<string, unknown>

  const out: Record<string, boolean> = {}
  for (const key of missing) {
    if (typeof legacyRaw[key] === 'boolean') out[key] = legacyRaw[key]
  }
  return Object.keys(out).length > 0 ? out : null
}

export function loadSettings(): Settings {
  const stored = readJson<unknown>(STORAGE_KEYS.settings, null)
  const legacy = legacyCueToggles(stored)
  if (!legacy) return coerceSettings(stored)

  const base = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {}
  const merged = coerceSettings({ ...base, ...legacy })
  // Write it back so the legacy blob is consulted exactly once.
  writeJson(STORAGE_KEYS.settings, merged)
  return merged
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = coerceSettings({ ...loadSettings(), ...patch })
  writeJson(STORAGE_KEYS.settings, next)
  return next
}

export function resetSettings(): Settings {
  writeJson(STORAGE_KEYS.settings, DEFAULT_SETTINGS)
  return { ...DEFAULT_SETTINGS }
}

/* --------------------------------------------------------- custom workouts */

function coerceWorkout(input: unknown): Workout | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.name !== 'string') return null
  if (!Array.isArray(raw.steps)) return null

  const workout: Workout = {
    id: raw.id,
    name: raw.name,
    description: typeof raw.description === 'string' ? raw.description : undefined,
    steps: raw.steps as Workout['steps'],
    builtIn: false, // anything read out of user storage is a user workout
  }
  if (validateWorkout(workout).length > 0) return null
  return workout
}

/** Never throws. Drops any record that fails validation rather than the lot. */
export function listCustomWorkouts(): Workout[] {
  const raw = readJson<unknown>(STORAGE_KEYS.customWorkouts, [])
  if (!Array.isArray(raw)) return []
  const out: Workout[] = []
  for (const item of raw) {
    const w = coerceWorkout(item)
    if (w) out.push(w)
  }
  return out
}

function persistCustomWorkouts(workouts: Workout[]): boolean {
  return writeJson(STORAGE_KEYS.customWorkouts, workouts)
}

export function getCustomWorkout(id: string): Workout | undefined {
  return listCustomWorkouts().find((w) => w.id === id)
}

export function createCustomWorkout(
  input: Omit<Workout, 'id' | 'builtIn'> & { id?: string },
): Workout {
  const workout: Workout = {
    id: input.id ?? generateId('workout'),
    name: input.name,
    description: input.description,
    steps: input.steps ?? [],
    builtIn: false,
  }
  const all = listCustomWorkouts()
  all.push(workout)
  persistCustomWorkouts(all)
  return workout
}

export function updateCustomWorkout(
  id: string,
  patch: Partial<Omit<Workout, 'id' | 'builtIn'>>,
): Workout | null {
  const all = listCustomWorkouts()
  const index = all.findIndex((w) => w.id === id)
  if (index === -1) return null
  const next: Workout = { ...all[index], ...patch, id, builtIn: false }
  all[index] = next
  persistCustomWorkouts(all)
  return next
}

export function renameCustomWorkout(id: string, name: string): Workout | null {
  return updateCustomWorkout(id, { name })
}

/**
 * Duplicate any workout — including a built-in — into the user's own list.
 * This is how a preset becomes editable without ever mutating the preset.
 */
export function duplicateWorkout(source: Workout, newName?: string): Workout {
  const copy: Workout = {
    id: generateId('workout'),
    name: newName ?? `${source.name} (copy)`,
    description: source.description,
    steps: JSON.parse(JSON.stringify(source.steps)) as Workout['steps'],
    builtIn: false,
  }
  const all = listCustomWorkouts()
  all.push(copy)
  persistCustomWorkouts(all)
  return copy
}

export function duplicateCustomWorkout(id: string, newName?: string): Workout | null {
  const source = getCustomWorkout(id)
  if (!source) return null
  return duplicateWorkout(source, newName)
}

export function deleteCustomWorkout(id: string): boolean {
  const all = listCustomWorkouts()
  const next = all.filter((w) => w.id !== id)
  if (next.length === all.length) return false
  persistCustomWorkouts(next)
  return true
}

/* ----------------------------------------------------------------- history */

export type LegsFeel = 'fresh' | 'normal' | 'heavy' | 'dead'

export interface HistoryEntry {
  id: string
  /** ISO-8601 timestamp of when the session was logged. */
  date: string
  workoutId?: string
  workoutName: string
  durationMs: number
  totalShuttles: number
  totalMeters: number
  levelsTrained: number[]
  /** Rate of perceived exertion, 1-10. */
  rpe?: number
  /** Self-rated turn quality, 1-5. */
  turnQuality?: number
  legs?: LegsFeel
  notes?: string
  /** False when the session was stopped early. */
  completed: boolean
}

const LEGS_VALUES: readonly string[] = ['fresh', 'normal', 'heavy', 'dead']

function coerceHistoryEntry(input: unknown): HistoryEntry | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  if (typeof raw.id !== 'string' || !raw.id) return null

  const num = (v: unknown, fallback = 0): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback

  const entry: HistoryEntry = {
    id: raw.id,
    date: typeof raw.date === 'string' ? raw.date : new Date(0).toISOString(),
    workoutId: typeof raw.workoutId === 'string' ? raw.workoutId : undefined,
    workoutName: typeof raw.workoutName === 'string' ? raw.workoutName : 'Unknown workout',
    durationMs: num(raw.durationMs),
    totalShuttles: num(raw.totalShuttles),
    totalMeters: num(raw.totalMeters),
    levelsTrained: Array.isArray(raw.levelsTrained)
      ? raw.levelsTrained.filter((l): l is number => typeof l === 'number' && Number.isFinite(l))
      : [],
    completed: typeof raw.completed === 'boolean' ? raw.completed : false,
  }
  if (typeof raw.rpe === 'number' && Number.isFinite(raw.rpe)) {
    entry.rpe = Math.min(10, Math.max(1, Math.round(raw.rpe)))
  }
  if (typeof raw.turnQuality === 'number' && Number.isFinite(raw.turnQuality)) {
    entry.turnQuality = Math.min(5, Math.max(1, Math.round(raw.turnQuality)))
  }
  if (typeof raw.legs === 'string' && LEGS_VALUES.includes(raw.legs)) {
    entry.legs = raw.legs as LegsFeel
  }
  if (typeof raw.notes === 'string') entry.notes = raw.notes
  return entry
}

/** Newest first. Never throws; skips unreadable records. */
export function listHistory(): HistoryEntry[] {
  const raw = readJson<unknown>(STORAGE_KEYS.history, [])
  if (!Array.isArray(raw)) return []
  const out: HistoryEntry[] = []
  for (const item of raw) {
    const entry = coerceHistoryEntry(item)
    if (entry) out.push(entry)
  }
  out.sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  return out
}

function persistHistory(entries: HistoryEntry[]): boolean {
  return writeJson(STORAGE_KEYS.history, entries)
}

export function addHistoryEntry(
  entry: Omit<HistoryEntry, 'id' | 'date'> & { id?: string; date?: string },
): HistoryEntry {
  const full: HistoryEntry = {
    ...entry,
    id: entry.id ?? generateId('session'),
    date: entry.date ?? new Date().toISOString(),
  }
  const all = listHistory()
  all.unshift(full)
  persistHistory(all)
  return full
}

export function updateHistoryEntry(
  id: string,
  patch: Partial<Omit<HistoryEntry, 'id'>>,
): HistoryEntry | null {
  const all = listHistory()
  const index = all.findIndex((e) => e.id === id)
  if (index === -1) return null
  const next = { ...all[index], ...patch, id }
  all[index] = next
  persistHistory(all)
  return next
}

export function deleteHistoryEntry(id: string): boolean {
  const all = listHistory()
  const next = all.filter((e) => e.id !== id)
  if (next.length === all.length) return false
  persistHistory(next)
  return true
}

export function clearHistory(): void {
  removeKey(STORAGE_KEYS.history)
}

export interface HistoryStats {
  sessionCount: number
  totalShuttles: number
  totalMeters: number
  totalDurationMs: number
  highestLevel: number | null
  lastSessionDate: string | null
}

export function historyStats(entries: HistoryEntry[] = listHistory()): HistoryStats {
  let totalShuttles = 0
  let totalMeters = 0
  let totalDurationMs = 0
  let highestLevel: number | null = null
  for (const e of entries) {
    totalShuttles += e.totalShuttles
    totalMeters += e.totalMeters
    totalDurationMs += e.durationMs
    for (const l of e.levelsTrained) {
      if (highestLevel === null || l > highestLevel) highestLevel = l
    }
  }
  return {
    sessionCount: entries.length,
    totalShuttles,
    totalMeters,
    totalDurationMs,
    highestLevel,
    lastSessionDate: entries.length > 0 ? entries[0].date : null,
  }
}

/* ------------------------------------------------------- bulk / export-import */

export interface HamrBackup {
  app: 'hamr-trainer'
  schemaVersion: number
  exportedAt: string
  settings: Settings
  customWorkouts: Workout[]
  history: HistoryEntry[]
}

export function exportAll(): HamrBackup {
  return {
    app: 'hamr-trainer',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    settings: loadSettings(),
    customWorkouts: listCustomWorkouts(),
    history: listHistory(),
  }
}

export function exportAllJson(pretty = true): string {
  return JSON.stringify(exportAll(), null, pretty ? 2 : 0)
}

export interface ImportResult {
  ok: boolean
  error?: string
  importedWorkouts: number
  importedHistory: number
  skipped: number
}

/**
 * Import a backup. `merge` keeps what is already stored and adds anything whose
 * id is new; otherwise the stored data is replaced. Malformed input returns
 * `{ ok: false }` — it never throws and never half-writes settings.
 */
export function importAll(
  json: string | HamrBackup | Record<string, unknown>,
  merge = true,
): ImportResult {
  const empty: ImportResult = {
    ok: false,
    importedWorkouts: 0,
    importedHistory: 0,
    skipped: 0,
  }
  let parsed: unknown
  try {
    parsed = typeof json === 'string' ? JSON.parse(json) : json
  } catch {
    return { ...empty, error: 'Not valid JSON' }
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ...empty, error: 'Backup is not an object' }
  }
  const raw = parsed as Record<string, unknown>
  if (raw.app !== undefined && raw.app !== 'hamr-trainer') {
    return { ...empty, error: 'Backup is from a different app' }
  }

  let skipped = 0

  const incomingWorkouts: Workout[] = []
  if (Array.isArray(raw.customWorkouts)) {
    for (const item of raw.customWorkouts) {
      const w = coerceWorkout(item)
      if (w) incomingWorkouts.push(w)
      else skipped += 1
    }
  }

  const incomingHistory: HistoryEntry[] = []
  if (Array.isArray(raw.history)) {
    for (const item of raw.history) {
      const e = coerceHistoryEntry(item)
      if (e) incomingHistory.push(e)
      else skipped += 1
    }
  }

  const existingWorkouts = merge ? listCustomWorkouts() : []
  const workoutIds = new Set(existingWorkouts.map((w) => w.id))
  let importedWorkouts = 0
  for (const w of incomingWorkouts) {
    if (workoutIds.has(w.id)) {
      skipped += 1
      continue
    }
    workoutIds.add(w.id)
    existingWorkouts.push(w)
    importedWorkouts += 1
  }

  const existingHistory = merge ? listHistory() : []
  const historyIds = new Set(existingHistory.map((e) => e.id))
  let importedHistory = 0
  for (const e of incomingHistory) {
    if (historyIds.has(e.id)) {
      skipped += 1
      continue
    }
    historyIds.add(e.id)
    existingHistory.push(e)
    importedHistory += 1
  }
  existingHistory.sort((a, b) => Date.parse(b.date) - Date.parse(a.date))

  persistCustomWorkouts(existingWorkouts)
  persistHistory(existingHistory)
  if (raw.settings && typeof raw.settings === 'object') {
    writeJson(STORAGE_KEYS.settings, coerceSettings(raw.settings))
  }
  writeJson(STORAGE_KEYS.schemaVersion, SCHEMA_VERSION)

  return { ok: true, importedWorkouts, importedHistory, skipped }
}

/** Wipe every `hamr.` key this app owns. Leaves other origin data alone. */
export function clearAll(): void {
  for (const key of Object.values(STORAGE_KEYS)) removeKey(key)
}

export function getLastWorkoutId(): string | null {
  return readJson<string | null>(STORAGE_KEYS.lastWorkoutId, null)
}

export function setLastWorkoutId(id: string | null): void {
  if (id === null) removeKey(STORAGE_KEYS.lastWorkoutId)
  else writeJson(STORAGE_KEYS.lastWorkoutId, id)
}
