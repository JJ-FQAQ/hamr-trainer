/**
 * useSettings.ts — React wrapper over the Phase 1 settings store.
 *
 * Reads lazily on first render (never at import time — Safari private mode
 * throws on `localStorage` access) and writes through `saveSettings`, which
 * coerces and clamps everything on the way in.
 */

import { useCallback, useMemo, useState } from 'react'
import { DEFAULT_SETTINGS, loadSettings, resetSettings, saveSettings } from '../storage/localStorage'
import type { Settings } from '../storage/localStorage'
import type { SessionSettings } from './sessionContract'
import type { UiPrefs } from './useUiPrefs'

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      return loadSettings()
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  })

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings(saveSettings(patch))
  }, [])

  const restoreDefaults = useCallback(() => {
    setSettings(resetSettings())
  }, [])

  return { settings, updateSettings, restoreDefaults }
}

/** Merge the stored settings with the UI-only toggles into one session input. */
export function useSessionSettings(settings: Settings, prefs: UiPrefs): SessionSettings {
  return useMemo(
    () => ({
      ...settings,
      levelAnnouncementEnabled: prefs.levelAnnouncementEnabled,
      restWarning30Enabled: prefs.restWarning30Enabled,
      restWarning10Enabled: prefs.restWarning10Enabled,
    }),
    [settings, prefs],
  )
}
