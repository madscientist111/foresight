import { defineConfig, devices } from '@playwright/test'

// The smoke walks the app against a fresh, in-memory PGlite database (PGLITE_DATA_DIR is unset),
// so every run starts from the seed with "today" pinned to 2026-12-06. Specs share one server and
// run one at a time in file-name order; the spec that moves the clock (the nightly run) is named
// to run last.
//
// E2E_MODE=build (default): builds everything and serves the SPA from the API, exactly like
//   `npm start`. This is what the final check runs.
// E2E_MODE=dev: the API (built) on E2E_PORT + 1 and the Vite dev server on E2E_PORT, proxying
//   /api to it. Vite compiles only the modules a page loads, so workers editing other route
//   folders in the same tree cannot break each other's run. Give every parallel run its own
//   E2E_PORT.
const MODE = process.env.E2E_MODE === 'dev' ? 'dev' : 'build'
const PORT = Number(process.env.E2E_PORT ?? 8795)
const API_PORT = MODE === 'dev' ? PORT + 1 : PORT
const BASE_URL = `http://localhost:${PORT}`
const ROOT = '--dir ../..'

const apiEnv = {
  PORT: String(API_PORT),
  // better-auth checks the Origin of cookie-carrying POSTs against its base URL: the browser's origin.
  BETTER_AUTH_URL: BASE_URL,
  FORESIGHT_TODAY: '2026-12-06',
}

const buildServers = [
  {
    command: `pnpm ${ROOT} build && pnpm ${ROOT} --filter @foresight/api start`,
    url: `${BASE_URL}/api/health`,
    env: apiEnv,
  },
]

const devServers = [
  {
    command: `pnpm ${ROOT} --filter @foresight/contracts build && pnpm ${ROOT} --filter @foresight/api build && pnpm ${ROOT} --filter @foresight/api start`,
    url: `http://localhost:${API_PORT}/api/health`,
    env: apiEnv,
  },
  {
    command: `pnpm exec vite --port ${PORT} --strictPort --bypass-lock`,
    url: BASE_URL,
    env: { FORESIGHT_API_URL: `http://localhost:${API_PORT}` },
  },
]

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: (MODE === 'dev' ? devServers : buildServers).map((server) => ({
    ...server,
    reuseExistingServer: false,
    timeout: 300_000,
    stdout: 'ignore' as const,
    stderr: 'pipe' as const,
  })),
})
