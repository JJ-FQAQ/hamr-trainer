import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { registerServiceWorker } from './pwa/registerSW'

/** The app's dark background, `--bg` in index.css. index.html and the manifest
 *  carry the same value so the iOS status bar shows no seam above the page. */
const THEME_COLOR_DARK = '#07090c'

/**
 * `env(safe-area-inset-*)` reports 0 unless the viewport meta carries
 * `viewport-fit=cover`. `index.html` belongs to the PWA phase, so the tag is
 * patched here instead of edited there — same effect, no file collision.
 */
function ensureViewport(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  const wanted = 'width=device-width, initial-scale=1.0, viewport-fit=cover'
  if (meta) {
    if (!meta.content.includes('viewport-fit')) meta.content = wanted
  } else {
    const created = document.createElement('meta')
    created.name = 'viewport'
    created.content = wanted
    document.head.appendChild(created)
  }

  if (!document.querySelector('meta[name="theme-color"]')) {
    const theme = document.createElement('meta')
    theme.name = 'theme-color'
    theme.content = THEME_COLOR_DARK
    document.head.appendChild(theme)
  }

  if (!document.title.includes('HAMR')) document.title = 'HAMR Trainer'
}

ensureViewport()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

/**
 * Offline support. Registered AFTER the first render is queued so precaching
 * never competes with the paint, and deliberately not awaited: a failed
 * registration costs offline mode, not the app. `registerServiceWorker`
 * already swallows its own errors and no-ops outside a secure context.
 */
void registerServiceWorker()
