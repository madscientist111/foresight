import { fileURLToPath } from 'node:url'
import { serve, type ServerType } from '@hono/node-server'
import { createApp } from './app.js'
import { createDb } from './db/client.js'
import { runMigrations } from './db/migrate.js'
import { seed } from './db/seed.js'
import { SEED_COMPANY_NAME } from './db/seed-data.js'
import { clockFromEnv } from './lib/clock.js'
import { createLogger } from './lib/logger.js'

const DEFAULT_PORT = 8787

// apps/web/dist, resolved from both src/index.ts and dist/index.js.
const WEB_DIST_DIR = fileURLToPath(new URL('../../web/dist', import.meta.url))

const logger = createLogger({
  base: { app: 'foresight-api', env: process.env.NODE_ENV ?? 'development' },
})

const readPort = (): number => {
  const raw = process.env.PORT
  if (raw === undefined || raw === '') return DEFAULT_PORT

  const port = Number(raw)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`PORT must be an integer between 0 and 65535; got "${raw}"`)
  }
  return port
}

const isPinned = (clock: ReturnType<typeof clockFromEnv>): boolean => clock.setToday !== undefined

const startServer = async (): Promise<void> => {
  const clock = clockFromEnv(process.env.FORESIGHT_TODAY)
  const port = readPort()

  const handle = await createDb({
    databaseUrl: process.env.DATABASE_URL,
    pgliteDataDir: process.env.PGLITE_DATA_DIR,
  })
  await runMigrations(handle)
  const seedResult = await seed({ db: handle.db, clock, logger })
  const seedCounts = seedResult.counts
  console.log(
    `Seed: ${SEED_COMPANY_NAME} ${seedResult.created ? 'created' : 'already present'} ` +
      `(${seedCounts.departments} departments, ${seedCounts.workLocations} locations, ${seedCounts.groups} groups, ` +
      `${seedCounts.categories} categories, ${seedCounts.policies} policies, ${seedCounts.rules} rules, ` +
      `${seedCounts.employees} employees, ${seedCounts.overrides} overrides)`,
  )

  const app = createApp({
    db: handle.db,
    dbKind: handle.kind,
    clock,
    logger,
    webDistDir: WEB_DIST_DIR,
  })

  const server: ServerType = serve({ fetch: app.fetch, port })
  const today = isPinned(clock) ? `${clock.today()} pinned` : `${clock.today()} real`
  console.log(
    `Foresight running at http://localhost:${port}  (today: ${today}, db: ${handle.kind})`,
  )

  let stopping = false
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return
    stopping = true

    logger.info('shutting down', { signal })
    server.close()
    await handle.close()
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void shutdown(signal)
    })
  }
}

void startServer().catch((error: unknown) => {
  logger.error('startup failed', { err: error })
  process.exit(1)
})
