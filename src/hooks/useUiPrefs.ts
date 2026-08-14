/**
 * useUiPrefs.ts — preferences that belong to the SHELL, not to a workout.
 *
 * This file used to also carry three audio toggles (`levelAnnouncementEnabled`,
 * `restWarning30Enabled`, `restWarning10Enabled`) because Phase 1's `Settings`
 * schema had no room for them. That arrangement is what let them rot: they were
 * persisted here, merged into the object passed to `createWorkoutSession`, and
 * read by nothing in the engine, and TypeScript could not see the gap because
 * they arrived as extra properties on a value rather than on a literal. They
 * are `Settings` fields now (see `storage/localStorage.ts`), with a one-time
 * migration out of this key so an OFF switch stays OFF.
 *
 * What is left is genuinely UI-only: whether the first-run card was dismissed.
 * Nothing in the engine or the audio layer should ever read this file.
 */

import { useCallback, useState } from 'react'

export interface UiPrefs {
  firstRunDismissed: boolean
}

export const DEFAULT_UI_PREFS: UiPrefs = {
  firstRunDismissed: false,
}

const UI_PREFS_KEY = 'hamr.uiPrefs'

function readPrefs(): UiPrefs {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_UI_PREFS }
    const raw = localStorage.getItem(UI_PREFS_KEY)
    if (!raw) return { ...DEFAULT_UI_PREFS }
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_UI_PREFS }
    const obj = parsed as Record<string, unknown>
    const out = { ...DEFAULT_UI_PREFS }
    for (const key of Object.keys(DEFAULT_UI_PREFS) as (keyof UiPrefs)[]) {
      if (typeof obj[key] === 'boolean') out[key] = obj[key]
    }
    return out
  } catch {
    return { ...DEFAULT_UI_PREFS }
  }
}

function writePrefs(prefs: UiPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return
    // Merge over whatever is already there instead of replacing it: the three
    // migrated cue toggles may still be sitting in this blob, and clobbering
    // them before `loadSettings()` has read them would silently reset a switch
    // the user turned off.
    let existing: Record<string, unknown> = {}
    try {
      const raw = localStorage.getItem(UI_PREFS_KEY)
      const parsed = raw ? (JSON.parse(raw) as unknown) : null
      if (parsed && typeof parsed === 'object') existing = parsed as Record<string, unknown>
    } catch {
      /* unreadable blob: fall through and write ours */
    }
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify({ ...existing, ...prefs }))
  } catch {
    /* private mode / quota: degrade, never crash */
  }
}

export function useUiPrefs() {
  const [prefs, setPrefs] = useState<UiPrefs>(() => readPrefs())

  const updatePrefs = useCallback((patch: Partial<UiPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...patch }
      writePrefs(next)
      return next
    })
  }, [])

  return { prefs, updatePrefs }
}
