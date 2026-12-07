import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    conditions: ['@foresight/source'],
  },
  ssr: {
    resolve: {
      conditions: ['@foresight/source'],
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Generous on purpose: every API test file builds a fresh PGlite database, which is slow on a busy machine.
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
})
