import { createDb, type DbHandle } from '../../src/db/client.js'
import { runMigrations } from '../../src/db/migrate.js'

/** A fresh in-memory PGlite database per call, migrated and ready for a test file. */
export const createTestDb = async (): Promise<DbHandle> => {
  const handle = await createDb({})
  await runMigrations(handle)
  return handle
}
