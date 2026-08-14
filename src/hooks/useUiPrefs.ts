/**
 * useUiPrefs.ts — UI-only preferences that Phase 1's `Settings` schema does not
 * carry yet.
 *
 * `saveSettings` runs everything through `coerceSettings`, which drops unknown
 * keys, and `src/storage/localStorage.ts` belongs to Phase 1 — so these three
 * audio toggles plus the first-run flag live in their own `hamr.` key instead
 * of being smuggled into the settings blob. Same namespace, same defensive
 * read/write rules, zero edits to a file this phase does not own.
 *
 * Later phase: fold these into `Settings` and delete this file.
 */

import { useCallback, useState } from 'react'

export interface UiPrefs {
  levelAnnouncementEnabled: boolean
  restWarning30Enabled: boolean
  restWarning10Enabled: boolean
  firstRunDismissed: boolean
}

export const DEFAULT_UI_PREFS: UiPrefs = {
  levelAnnouncementEnabled: true,
  restWarning30Enabled: true,
  restWarning10Enabled: true,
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
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify(prefs))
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
