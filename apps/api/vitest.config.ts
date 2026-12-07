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
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
})
