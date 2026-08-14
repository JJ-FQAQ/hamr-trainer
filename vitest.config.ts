import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The Phase 1 engine is pure logic — no DOM needed, and a node environment
    // keeps the storage module honest about guarding `localStorage` access.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
