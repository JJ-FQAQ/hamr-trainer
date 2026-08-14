/**
 * useSettings.ts — React wrapper over the Phase 1 settings store.
 *
 * Reads lazily on first render (never at import time — Safari private mode
 * throws on `localStorage` access) and writes through `saveSettings`, which
 * coerces and clamps everything on the way in.
 */

import { useCallback, useState } from 'react'
import { DEFAULT_SETTINGS, loadSettings, resetSettings, saveSettings } from '../storage/localStorage'
import type { Settings } from '../storage/localStorage'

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
