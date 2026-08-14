/**
 * useTheme.ts — stamps `data-theme` on <html>.
 *
 * Dark is the default and the field default: this thing gets read outdoors, in
 * sunlight, at arm's length. 'system' follows prefers-color-scheme live.
 */

import { useEffect } from 'react'
import type { Settings } from '../storage/localStorage'

function apply(theme: 'dark' | 'light'): void {
  const root = document.documentElement
  root.setAttribute('data-theme', theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#07090c' : '#f4f5f7')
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
