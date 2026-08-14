/// <reference types="vite-plugin-pwa/client" />

// Declares the `virtual:pwa-register` module that vite-plugin-pwa generates at
// build time. Without this, `tsc -b` cannot resolve the dynamic import in
// registerSW.ts, even though Vite resolves it fine at build time.
