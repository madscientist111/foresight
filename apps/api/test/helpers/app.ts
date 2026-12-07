import { createApp, type AppDeps } from '../../src/app.js'
import { createAuth, type Auth } from '../../src/auth/auth.js'
import type { Db, DbHandle } from '../../src/db/client.js'
import { DEFAULT_TODAY, createPinnedClock, type PinnedClock } from '../../src/lib/clock.js'
import { createCapturingLogger } from '../../src/lib/logger.js'
import { createTestDb } from './db.js'

/** The secret every test auth is built with; long enough for better-auth and fixed across runs. */
export const TEST_AUTH_SECRET = 'test-secret-test-secret-test-secret-00'

/** The base URL the test auth is built with; better-auth's CSRF check trusts this origin. */
export const TEST_BASE_URL = 'http://localhost:8787'

export type TestApp = {
  app: ReturnType<typeof createApp>
  deps: AppDeps
  logger: ReturnType<typeof createCapturingLogger>
  clock: PinnedClock
  auth: Auth
  db: Db
  close: () => Promise<void>
}

/**
 * Builds the app under test with fast defaults: fresh in-memory PGlite, pinned demo date,
 * capturing logger, test routes on and a real better-auth instance on the test database. A
 * database passed in `overrides.db` is borrowed, so the returned `close()` never closes a
 * database this helper did not create.
 */
export const createTestApp = async (overrides: Partial<AppDeps> = {}): Promise<TestApp> => {
  const providedDb = overrides.db
  const handle: DbHandle = providedDb
    ? { db: providedDb, kind: overrides.dbKind ?? 'pglite', close: () => Promise.resolve() }
    : await createTestDb()

  const pinnedClock = createPinnedClock(DEFAULT_TODAY)
  const logger = createCapturingLogger()
  const auth =
    overrides.auth ??
    createAuth({ db: handle.db, secret: TEST_AUTH_SECRET, baseURL: TEST_BASE_URL })

  const deps: AppDeps = {
    db: handle.db,
    dbKind: handle.kind,
    clock: pinnedClock,
    logger,
    enableTestRoutes: true,
    ...overrides,
    auth,
  }
  const app = createApp(deps)

  const close = async (): Promise<void> => {
    if (!providedDb) await handle.close()
  }

  return { app, deps, logger, clock: pinnedClock, auth, db: handle.db, close }
}
