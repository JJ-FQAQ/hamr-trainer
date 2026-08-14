/**
 * sessionFactory.ts — THE ONLY BINDING SITE between the UI and the engine.
 *
 * ============================================================================
 * TO SWAP IN PHASE 2A's REAL ENGINE, change the SWAP line below to:
 *
 *     export { createWorkoutSession } from '../engine/session'
 *
 * and set USING_MOCK_SESSION to false. Nothing else in the UI imports a
 * session implementation — every screen goes through `useWorkoutSession`,
 * which goes through here.
 * ============================================================================
 *
 * No adapter is needed. `sessionContract.ts` was written against the real
 * module's field names (`roundCount`, `restSecondsRemaining`, `manualHold`,
 * `highestLevel: number`, `readonly compiled`), and 2A's types are a strict
 * superset of this contract:
 *
 *   - their `SessionStatus` union is identical
 *   - their `SessionSnapshot` has every field here, plus extras we ignore
 *   - their `supports` object is identical
 *   - their `createWorkoutSession(workout, settings: Settings, overrides?)`
 *     accepts our `SessionSettings` because it extends `Settings`, and the
 *     third parameter is optional
 *
 * So the structural assignment below typechecks as-is against either one.
 */

import { createMockWorkoutSession } from './mockSession'
import type { CreateWorkoutSession } from './sessionContract'

// SWAP: replace this binding with the real engine.
export const createWorkoutSession: CreateWorkoutSession = createMockWorkoutSession

/** True while the UI is running on the placeholder engine. */
export const USING_MOCK_SESSION = true
