/**
 * sessionFactory.ts — THE ONLY BINDING SITE between the UI and the engine.
 *
 * Nothing in the UI imports a session implementation directly: every screen
 * goes through `useWorkoutSession`, which goes through here. That is what made
 * the placeholder swap a one-line change.
 *
 * WIRED TO THE REAL ENGINE (Phase 3). The placeholder that stood in for it
 * while the UI and the audio engine were built in parallel is gone — see
 * `src/hooks/mockSession.ts` in git history if you ever need to render the
 * screens without the audio layer. It was deleted rather than left in place
 * because a stale binding here is invisible: the app runs, it just runs with a
 * bare oscillator, no wake lock and no voice cues, and nothing on screen says
 * so once the banner below is off.
 *
 * No adapter is needed. `sessionContract.ts` was written against the real
 * module's field names (`roundCount`, `restSecondsRemaining`, `manualHold`,
 * `highestLevel: number`, `readonly compiled`), and the engine's types are a
 * strict superset of that contract:
 *
 *   - `SessionStatus` is the same seven-member union
 *   - `SessionSnapshot` has every field the contract names, plus extras
 *     (`runnerStatus`, `nextLevel`, `intervalMs`, `audioState`, `wakeLock`, …)
 *     that the UI simply ignores
 *   - `supports` is the same four booleans
 *   - `createWorkoutSession(workout, settings: Settings, overrides?)` accepts
 *     our `SessionSettings` because it extends `Settings`, and the third
 *     parameter is optional
 *
 * The annotated re-export below is the check: if the engine ever drifts from
 * the contract, this line stops compiling instead of failing at runtime.
 */

import { createWorkoutSession as createRealWorkoutSession } from '../engine/session'
import type { CreateWorkoutSession } from './sessionContract'

export const createWorkoutSession: CreateWorkoutSession = createRealWorkoutSession

/**
 * False since Phase 3. Kept (rather than deleted along with the mock) so the
 * Settings screen keeps its explicit "this is a placeholder" banner wired up:
 * if anyone ever binds a stand-in here again, flipping this back to `true` is
 * how they tell the user, and the flag exists to be flipped.
 */
export const USING_MOCK_SESSION = false
