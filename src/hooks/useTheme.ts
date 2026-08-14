/**
 * useTheme.ts — stamps `data-theme` on <html>.
 *
 * Dark is the default and the field default: this thing gets read outdoors, in
 * sunlight, at arm's length. 'system' follows prefers-color-scheme live.
 */

import { useEffect } from 'react'
import type { Settings } from '../storage/localStorage'

/**
 * `--bg` for each theme, copied from index.css. The status bar is tinted with
 * this and the page paints underneath it, so a value that merely looks close
 * reads as a horizontal seam across the top of the screen. The dark one also
 * has to match index.html's `theme-color` and the manifest's `theme_color`
 * (vite.config.ts THEME_COLOR) — that is the colour shown before this hook
 * ever runs.
 */
const BG: Record<'dark' | 'light', string> = {
  dark: '#07090c',
  light: '#f3f5f8',
}

function apply(theme: 'dark' | 'light'): void {
  const root = document.documentElement
  root.setAttribute('data-theme', theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', BG[theme])
}

export function useTheme(theme: Settings['theme']): void {
  useEffect(() => {
    if (theme !== 'system') {
      apply(theme)
      return
    }
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const sync = () => apply(mq.matches ? 'light' : 'dark')
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [theme])
}
