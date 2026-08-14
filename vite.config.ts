import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * Deployed to GitHub Pages at https://JJ-FQAQ.github.io/hamr-trainer/, so every
 * asset URL, the manifest `scope`, the `start_url` and the service worker's own
 * registration path all have to be prefixed. Getting `base` wrong here is the
 * classic Pages failure: a white screen and 404s on every chunk.
 */
const BASE = '/hamr-trainer/'

/**
 * Dark, because this is a field tool used outdoors and at 0500.
 *
 * This is `--bg` from src/index.css, verbatim. The manifest, the `theme-color`
 * meta in index.html, the pre-mount background and `useTheme`'s runtime value
 * must all be this exact colour: iOS tints the status bar with theme_color and
 * paints the page under it (`black-translucent` + `viewport-fit=cover`), so any
 * disagreement shows up as a visible horizontal seam across the top of a
 * standalone install.
 */
const THEME_COLOR = '#07090c'

export default defineConfig({
  base: BASE,
  plugins: [
    react(),
    VitePWA({
      // The user is on a track, mid-workout, possibly with no signal. Take the
      // update silently on the next load rather than prompting.
      registerType: 'autoUpdate',
      // We register from src/pwa/registerSW.ts (called by main.tsx) so the app
      // controls timing and can report failure honestly.
      injectRegister: null,
      strategies: 'generateSW',
      // No `includeAssets`: everything in public/ is copied into dist/ and is
      // already matched by the workbox glob below, and listing a file twice
      // puts a duplicate entry in the precache manifest.
      manifest: {
        id: BASE,
        name: 'HAMR Trainer',
        short_name: 'HAMR',
        description:
          'Drift-free pacing for the USAF 20 m HAMR shuttle run. Works offline.',
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        orientation: 'portrait',
        background_color: THEME_COLOR,
        theme_color: THEME_COLOR,
        categories: ['fitness', 'health', 'sports'],
        icons: [
          {
            src: `${BASE}icon-192.png`,
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: `${BASE}icon-512.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            // Android crops icons to an arbitrary shape; this one keeps all of
            // its content inside the guaranteed-safe inner region.
            src: `${BASE}icon-512-maskable.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache EVERYTHING the build emits. The app has no backend and no
        // remote assets, so "offline" and "online" are the same code path, and
        // a runtime-caching strategy would only add a way to be half-installed.
        // `webmanifest` is deliberately absent: the plugin injects the manifest
        // into the precache itself, and matching it here too duplicates it.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff,woff2}'],
        navigateFallback: `${BASE}index.html`,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
      devOptions: {
        // A service worker in dev caches the very thing you are editing.
        enabled: false,
      },
    }),
  ],
})
