import { createApp, type AppDeps } from '../../src/app.js'
import type { DbHandle } from '../../src/db/client.js'
import { DEFAULT_TODAY, createPinnedClock, type PinnedClock } from '../../src/lib/clock.js'
import { createCapturingLogger } from '../../src/lib/logger.js'
import { createTestDb } from './db.js'

export type TestApp = {
  app: ReturnType<typeof createApp>
  deps: AppDeps
  logger: ReturnType<typeof createCapturingLogger>
  clock: PinnedClock
  close: () => Promise<void>
}

/**
 * Builds the app under test with fast defaults: fresh in-memory PGlite, pinned demo date,
 * capturing logger and test routes on. A database passed in `overrides.db` is borrowed, so
 * the returned `close()` never closes a database this helper did not create.
 */
export const createTestApp = async (overrides: Partial<AppDeps> = {}): Promise<TestApp> => {
  const providedDb = overrides.db
  const handle: DbHandle = providedDb
    ? { db: providedDb, kind: overrides.dbKind ?? 'pglite', close: () => Promise.resolve() }
    : await createTestDb()

  const pinnedClock = createPinnedClock(DEFAULT_TODAY)
  const logger = createCapturingLogger()
  const deps: AppDeps = {
    db: handle.db,
    dbKind: handle.kind,
    clock: pinnedClock,
    logger,
    enableTestRoutes: true,
    ...overrides,
  }
  const app = createApp(deps)

  const close = async (): Promise<void> => {
    if (!providedDb) await handle.close()
  }

  return { app, deps, logger, clock: pinnedClock, close }
}
