import { fileURLToPath } from 'node:url'
import { serve, type ServerType } from '@hono/node-server'
import { createApp } from './app.js'
import { createAuth } from './auth/auth.js'
import { createDb, type DbKind } from './db/client.js'
import { runMigrations } from './db/migrate.js'
import { seed } from './db/seed.js'
import {
  GLOBEX_COMPANY_ID,
  SEED_COMPANY_ID,
  SEED_COMPANY_NAME,
  SEED_PASSWORD,
  SEED_USERS,
  type SeedUser,
} from './db/seed-data.js'
import type { Role } from './api/context.js'
import { clockFromEnv } from './lib/clock.js'
import { createLogger } from './lib/logger.js'
import { createRecompute, enqueueStartupJobs } from './recompute/index.js'
import { listCompaniesForNightly } from './db/queries/nightly_runs.queries.js'
import { createNightly, createNightlyScheduler } from './nightly/index.js'

const DEFAULT_PORT = 8787

// Fixed, so a fresh clone starts without a .env; any deployment sets BETTER_AUTH_SECRET.
const DEV_AUTH_SECRET = 'foresight-development-secret-foresight-not-for-production'

// Where the Vite dev server runs; its /api calls must pass better-auth's CSRF origin check.
const DEV_WEB_ORIGINS = ['http://localhost:5173']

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

const readAuthSecret = (): string => {
  const secret = process.env.BETTER_AUTH_SECRET
  if (secret !== undefined && secret !== '') return secret

  logger.warn('BETTER_AUTH_SECRET is not set; using the development default')
  return DEV_AUTH_SECRET
}

// LLD: 4 workers on Postgres; PGlite has one connection, so more workers would only queue on it.
const readWorkerCount = (kind: DbKind): number => {
  const raw = process.env.RECOMPUTE_WORKERS
  if (raw === undefined || raw === '') return kind === 'postgres' ? 4 : 1

  const count = Number(raw)
  if (!Number.isInteger(count) || count < 1 || count > 64) {
    throw new Error(`RECOMPUTE_WORKERS must be an integer between 1 and 64; got "${raw}"`)
  }
  return count
}

const isPinned = (clock: ReturnType<typeof clockFromEnv>): boolean => clock.setToday !== undefined

const MEMBERSHIP_LABEL: Record<Role, string> = {
  owner: 'owner',
  hr_admin: 'HR admin',
  employee: 'employees',
}

const labelOf = (user: SeedUser): string =>
  user.memberships.length > 1
    ? 'both companies'
    : MEMBERSHIP_LABEL[user.memberships[0]?.role ?? 'employee']

/** One line the demo audience can copy from: the seeded logins, grouped where roles repeat. */
const describeSeedUsers = (): string => {
  const groups: { label: string; emails: string[] }[] = []
  for (const user of SEED_USERS) {
    const label = labelOf(user)
    const last = groups.at(-1)
    if (last && last.label === label) last.emails.push(user.email)
    else groups.push({ label, emails: [user.email] })
  }
  return groups.map((group) => `${group.emails.join(', ')} (${group.label})`).join(', ')
}

const startServer = async (): Promise<void> => {
  const clock = clockFromEnv(process.env.FORESIGHT_TODAY)
  const port = readPort()

  const handle = await createDb({
    databaseUrl: process.env.DATABASE_URL,
    pgliteDataDir: process.env.PGLITE_DATA_DIR,
  })
  await runMigrations(handle)

  const auth = createAuth({
    db: handle.db,
    secret: readAuthSecret(),
    baseURL: process.env.BETTER_AUTH_URL ?? `http://localhost:${port}`,
    trustedOrigins: DEV_WEB_ORIGINS,
  })

  const seedResult = await seed({ db: handle.db, clock, logger, auth })
  const seedCounts = seedResult.counts
  console.log(
    `Seed: ${SEED_COMPANY_NAME} ${seedResult.created ? 'created' : 'already present'} ` +
      `(${seedCounts.departments} departments, ${seedCounts.workLocations} locations, ${seedCounts.groups} groups, ` +
      `${seedCounts.categories} categories, ${seedCounts.policies} policies, ${seedCounts.rules} rules, ` +
      `${seedCounts.employees} employees, ${seedCounts.overrides} overrides)`,
  )
  console.log(`Sign in (password ${SEED_PASSWORD}): ${describeSeedUsers()}`)

  // The seed writes inputs only: the first start resolves everyone, and the queue is drained before
  // the server listens so the first page already shows stored assignments.
  const recompute = createRecompute({ db: handle.db, clock, logger })
  const startupJobs = await enqueueStartupJobs({
    db: handle.db,
    clock,
    companyIds: [SEED_COMPANY_ID, GLOBEX_COMPANY_ID],
  })
  const drained = await recompute.drain()
  console.log(`Recompute: ${startupJobs.length} start-up jobs queued, ${drained} jobs run`)

  // The nightly runner is the same catch-up the endpoint offers and the scheduler calls.
  const nightly = createNightly({ db: handle.db, clock, logger, recompute })

  const app = createApp({
    db: handle.db,
    dbKind: handle.kind,
    clock,
    logger,
    auth,
    webDistDir: WEB_DIST_DIR,
    nightly,
  })

  const server: ServerType = serve({ fetch: app.fetch, port })
  recompute.startWorkers({ count: readWorkerCount(handle.kind) })

  // A pinned clock has no midnight to wait for: the demo moves the date through the endpoint.
  const scheduler = isPinned(clock)
    ? undefined
    : createNightlyScheduler({
        now: clock.now,
        listCompanies: () => listCompaniesForNightly(handle.db),
        runNightly: nightly.runNightly,
        logger,
      })
  scheduler?.start()
  console.log(
    scheduler === undefined
      ? 'Nightly: clock pinned, scheduler off (POST /api/admin/nightly moves the date)'
      : 'Nightly: scheduler every 15 min',
  )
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
    scheduler?.stop()
    await recompute.stop()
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
