# HAMR Trainer — Phase 1 notes (foundation)

iPhone-first PWA for training the USAF 20 m HAMR shuttle run.

Phase 1 shipped the **data + engine + storage + tests**. There is no UI, no
audio, and no PWA shell yet — `src/App.tsx` is still the untouched Vite starter.
Phase 2 owns all of that.

```
npm run test        # vitest run  -> 102 tests
npm run typecheck   # tsc -b
npm run build       # tsc -b && vite build
```

---

## Where things live

| File | What it owns |
|---|---|
| `src/data/hamrLevels.ts` | The protocol table (levels 1-21). Single source of truth. |
| `src/data/presets.ts` | The six built-in workouts, as plain data. |
| `src/engine/hamrTiming.ts` | Pure timing + distance math. No clock. |
| `src/engine/workoutScheduler.ts` | Workout model + pure compiler to an absolute-offset event list. |
| `src/engine/workoutState.ts` | The drift-free runtime. Injectable clock, listener-based. |
| `src/storage/localStorage.ts` | Namespaced (`hamr.`), defensive persistence. |
| `src/tests/` | Vitest suites + `fakeClock.ts` helper (not a test file). |

Two invariants Phase 2 must not break:

1. **Never round a timing value.** `shuttleIntervalMs(5)` is `6857.142857…`.
   Display helpers (`displayIntervalSeconds`, `formatIntervalSeconds`) round;
   nothing rounded ever goes back into scheduling.
2. **Never chain timers off a callback.** The runner already fires against
   absolute targets. Do not add a `setInterval` or a `setTimeout(interval)`
   loop next to it for animation — read `getSnapshot()` from a
   `requestAnimationFrame` loop instead.

---

## `src/data/hamrLevels.ts`

```ts
interface HamrLevel { level: number; shuttles: number; speedKmh: number }

const HAMR_LEVELS: readonly HamrLevel[]      // 21 entries
const MIN_LEVEL: number                      // 1
const MAX_LEVEL: number                      // 21
const TOTAL_HAMR_SHUTTLES: number            // 249 (= 4980 m)

function isValidLevel(level: number): boolean
function getLevel(level: number): HamrLevel          // throws RangeError if 1-21 fails
function levelSpeedKmh(level: number): number
function levelShuttleCount(level: number): number
```

## `src/engine/hamrTiming.ts`

```ts
const SHUTTLE_METERS: number                 // 20
const MS_PER_SHUTTLE_AT_1_KMH: number        // 72000

// timing (full float precision — do not round these)
function shuttleIntervalMs(level: number): number          // 72000 / speedKmh
function shuttleIntervalSeconds(level: number): number
function levelDurationMs(level: number): number

// protocol position
function cumulativeShuttlesThroughLevel(level: number): number
function firstGlobalShuttleOfLevel(level: number): number
function shuttleToLevel(globalShuttleNumber: number):
  { level: number; shuttleWithinLevel: number }
function elapsedMsAtGlobalShuttle(globalShuttleNumber: number): number

// distance
function shuttlesToMeters(shuttles: number): number
function shuttlesToKm(shuttles: number): number
function metersToShuttles(meters: number): number
function metersToMiles(meters: number): number

// display only (these round)
function displayIntervalSeconds(level: number, digits?: number): number   // 6.86
function formatIntervalSeconds(level: number, digits?: number): string    // "6.86"
function formatLevelSpeed(level: number, digits?: number): string         // "10.5 km/h"
function formatDuration(ms: number): string                              // "2:00" / "1:02:05"
function formatDistance(meters: number): string                          // "480 m" / "4.98 km"
```

## `src/engine/workoutScheduler.ts`

```ts
type WorkoutStep =
  | { type: 'shuttles'; level: number; count: number }
  | { type: 'rest'; durationMs: number }
  | { type: 'manual'; label: string; count: number }

interface Workout {
  id: string; name: string; description?: string
  steps: WorkoutStep[]; builtIn: boolean
}

type ScheduledEventKind =
  'countdown' | 'shuttle' | 'levelChange' | 'restStart' | 'restWarning' | 'restEnd' | 'complete'

interface ScheduledEvent {
  atMs: number                     // ABSOLUTE offset from t0
  kind: ScheduledEventKind
  level?: number
  shuttleInLevel?: number          // resets when the level changes
  shuttleInStep?: number
  globalShuttle?: number           // cumulative across the workout
  stepIndex: number
  meta?: Record<string, unknown>
}

interface ManualHoldPoint { stepIndex: number; atMs: number; label: string; count: number }

interface CompiledWorkout {
  workoutId: string; workoutName: string
  events: ScheduledEvent[]
  startOffsetMs: number            // the "GO" moment (end of countdown)
  totalDurationMs: number
  totalShuttles: number; totalMeters: number
  levelsTrained: number[]
  manualHolds: ManualHoldPoint[]
}

interface CompileOptions {
  countdownSeconds?: number        // default 3; 0 disables
  countdownIntervalMs?: number     // default 1000
  restWarningSeconds?: number[]    // default [30,10,5,4,3,2,1]
}

function compileWorkout(workout: Workout, options?: CompileOptions): CompiledWorkout
function compileWorkoutEvents(workout: Workout, options?: CompileOptions): ScheduledEvent[]
function summarizeWorkout(workout: Workout): WorkoutSummary
function stepRoundIndices(workout: Workout): number[]
function nextShuttleLevel(workout: Workout, fromStepIndex: number): number | undefined
function validateWorkout(workout: Workout): ValidationIssue[]
function isValidWorkout(workout: Workout): boolean

// step constructors
function shuttlesStep(level: number, count: number): WorkoutStep
function restStep(durationMs: number): WorkoutStep
function restSeconds(seconds: number): WorkoutStep
function manualStep(label: string, count: number): WorkoutStep

interface WorkoutSummary {
  totalShuttles: number; timedShuttles: number; manualShuttles: number
  totalMeters: number; totalRestMs: number
  levelsTrained: number[]; estimatedDurationMs: number; roundCount: number
}
```

`meta` payloads Phase 2 can rely on:

| kind | meta |
|---|---|
| `countdown` | `{ label: '3'\|'2'\|'1'\|'GO', secondsRemaining, isGo? }` |
| `shuttle` | `{ intervalMs, shuttlesInStep }` |
| `levelChange` | `{ fromLevel, toLevel, intervalMs }` |
| `restStart` | `{ durationMs, nextLevel? }` |
| `restWarning` | `{ secondsRemaining: 30\|10\|5\|4\|3\|2\|1 }` |
| `restEnd` | `{ durationMs }` |
| `complete` | `{ totalShuttles }` |

Compiler rules worth knowing before wiring audio:

- The beep marks **arrival at the far line**, so the first shuttle of a step
  fires one full interval after the step starts. Nothing fires at t=0.
- `levelChange` fires only on a real change, never for the first shuttle step,
  and never when the same level resumes after a rest.
- A `manual` step consumes **zero** timeline time and emits **no** timed events.
  It shows up in `compiled.manualHolds`, and the runner parks on it.

## `src/engine/workoutState.ts`

```ts
interface Clock {
  now(): number
  setTimer(callback: () => void, delayMs: number): TimerHandle
  clearTimer(handle: TimerHandle): void
}
function createRealtimeClock(): Clock          // performance.now + setTimeout, lazily

type RunnerStatus = 'idle' | 'running' | 'paused' | 'holding' | 'complete' | 'stopped'

interface WorkoutRunnerOptions {
  compiled: CompiledWorkout
  clock?: Clock                 // inject for tests
  onNotify?: RunnerListener
  earlyToleranceMs?: number     // default 1
}

class WorkoutRunner {
  constructor(options: WorkoutRunnerOptions)
  readonly compiled: CompiledWorkout

  addListener(listener: RunnerListener): () => void   // returns unsubscribe
  removeListener(listener: RunnerListener): void

  start(): void                 // (re)start from the top
  pause(): boolean
  resume(): boolean
  toggle(): void
  advanceManual(): boolean      // leave a self-paced step
  stop(): void

  getStatus(): RunnerStatus
  getSnapshot(): WorkoutSnapshot
  elapsedMs(): number
  msUntilNextBeep(): number | null
  msUntilNextEvent(): number | null
}
function createWorkoutRunner(options: WorkoutRunnerOptions): WorkoutRunner

type RunnerNotification =
  | { type: 'event'; event: ScheduledEvent; eventIndex: number;
      scheduledAtMs: number; firedAtMs: number; latenessMs: number; snapshot: WorkoutSnapshot }
  | { type: 'hold'; hold: ManualHoldPoint; snapshot: WorkoutSnapshot }
  | { type: 'status'; status: RunnerStatus; snapshot: WorkoutSnapshot }

interface WorkoutSnapshot {
  status: RunnerStatus; workoutId: string; workoutName: string
  elapsedMs: number; totalDurationMs: number; progress: number
  stepIndex: number; roundIndex: number
  level?: number; shuttleInLevel?: number; shuttleInStep?: number
  globalShuttle: number; totalShuttles: number
  currentIntervalMs?: number
  msUntilNextBeep: number | null; msUntilNextEvent: number | null
  isResting: boolean; restRemainingMs: number | null
  activeHold: ManualHoldPoint | null
  firedEventCount: number; totalEventCount: number
}
```

Wiring notes for Phase 2:

- Audio: subscribe with `addListener`, switch on `notification.event.kind`.
  `latenessMs` tells you how late the wake was — if it exceeds roughly half an
  interval, consider skipping that beep's sound rather than stacking two.
- UI: do **not** re-render per notification for the countdown ring. Poll
  `getSnapshot()` from `requestAnimationFrame` and re-render on state changes.
- A listener that throws does not stop the workout (the next wake is armed in a
  `finally`), but the error does propagate — wrap your audio calls.

## `src/storage/localStorage.ts`

```ts
const STORAGE_PREFIX: string     // 'hamr.'
const STORAGE_KEYS: { schemaVersion, settings, customWorkouts, history, lastWorkoutId }
const DEFAULT_SETTINGS: Settings

function setStorageBackend(backend: StorageLike | null): void   // tests / forced-off
function resetStorageBackend(): void
function getStorage(): StorageLike | null
function isStorageAvailable(): boolean
function generateId(prefix?: string): string

function loadSettings(): Settings
function saveSettings(patch: Partial<Settings>): Settings
function resetSettings(): Settings

function listCustomWorkouts(): Workout[]
function getCustomWorkout(id: string): Workout | undefined
function createCustomWorkout(input): Workout
function updateCustomWorkout(id: string, patch): Workout | null
function renameCustomWorkout(id: string, name: string): Workout | null
function duplicateWorkout(source: Workout, newName?: string): Workout   // works on built-ins
function duplicateCustomWorkout(id: string, newName?: string): Workout | null
function deleteCustomWorkout(id: string): boolean

function listHistory(): HistoryEntry[]            // newest first
function addHistoryEntry(entry): HistoryEntry
function updateHistoryEntry(id: string, patch): HistoryEntry | null
function deleteHistoryEntry(id: string): boolean
function clearHistory(): void
function historyStats(entries?: HistoryEntry[]): HistoryStats

function exportAll(): HamrBackup
function exportAllJson(pretty?: boolean): string
function importAll(json: string | HamrBackup | Record<string, unknown>, merge?: boolean): ImportResult
function clearAll(): void
function getLastWorkoutId(): string | null
function setLastWorkoutId(id: string | null): void

interface Settings {
  volume: number; beepEnabled: boolean; voiceCuesEnabled: boolean
  levelAnnouncementEnabled: boolean                      // added after Phase 1
  restWarning30Enabled: boolean; restWarning10Enabled: boolean   // ditto
  vibrationEnabled: boolean; countdownSeconds: number; halfwayCueEnabled: boolean
  keepScreenAwake: boolean; theme: 'dark'|'light'|'system'
  units: 'metric'|'imperial'; lastWorkoutId: string | null
}

interface HistoryEntry {
  id: string; date: string           // ISO-8601
  workoutId?: string; workoutName: string
  durationMs: number; totalShuttles: number; totalMeters: number
  levelsTrained: number[]
  rpe?: number                       // 1-10
  turnQuality?: number               // 1-5
  legs?: 'fresh'|'normal'|'heavy'|'dead'
  notes?: string; completed: boolean
}
```

Reads never throw: corrupt JSON, missing keys, a blocked Safari private-mode
store and out-of-range values all fall back to defaults, and a single bad record
is dropped rather than the whole list. Nothing touches `localStorage` at import
time.

## `src/data/presets.ts`

```ts
const BUILT_IN_WORKOUTS: readonly Workout[]   // the six below, in this order
const L5_L6_BRIDGE: Workout          // 24 shuttles / 480 m — the flagship
const LEVEL_5_REPEATS: Workout       // 24 / 480
const LEVEL_6_EXPOSURE: Workout      // 16 / 320
const PROGRESSIVE_HAMR: Workout      // 12 / 240, ends on a rest so it repeats
const TURN_TECHNIQUE: Workout        // 6 self-paced rounds, 12 / 240
const FULL_HAMR_SIMULATION: Workout  // 249 / 4980, generated from the table

function getBuiltInWorkout(id: string): Workout | undefined
function isBuiltInWorkoutId(id: string): boolean
function cloneWorkout(workout: Workout): Workout
```

---

## Known gaps (Phase 2 / 3)

- No UI, no audio engine, no PWA manifest or service worker. `src/App.tsx`,
  `src/App.css`, `src/index.css` and `src/assets/` are still Vite boilerplate.
- Manual (self-paced) steps hold the runner but have no UI affordance yet —
  Phase 2 needs a Next button bound to `advanceManual()`.
- Nothing writes history yet; the runtime does not auto-log a finished session.
  Phase 2 should call `addHistoryEntry` from the completion handler.
- `oxlint` came with the Vite template and has not been tuned or run in CI.
