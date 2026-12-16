import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { migrate as migrateNodePg } from 'drizzle-orm/node-postgres/migrator'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator'
import type { PgliteDatabase } from 'drizzle-orm/pglite'
import type { Db, DbHandle } from './client.js'
import type * as schema from './schema/index.js'

/** `apps/api/drizzle`, resolved from both src/db (tests, tsx) and dist/db (build). */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url))

/** PGlite returns `{ rows }`, node-postgres a result object; accept both without leaking the driver. */
const rowsOf = (result: unknown): unknown[] => {
  if (Array.isArray(result)) return result
  if (typeof result === 'object' && result !== null && 'rows' in result) {
    const rows: unknown = result.rows
    return Array.isArray(rows) ? rows : []
  }
  return []
}

export const assertBtreeGist = async (db: Db): Promise<void> => {
  const rows = rowsOf(
    await db.execute(sql`select 1 from pg_extension where extname = 'btree_gist'`),
  )
  if (rows.length === 0) {
    throw new Error(
      'btree_gist extension is missing: the database must allow CREATE EXTENSION btree_gist (see docs/working-notes/project-setup.md)',
    )
  }
}

/** Applies the migrations in `apps/api/drizzle`; re-running it writes nothing. */
export const runMigrations = async (handle: DbHandle): Promise<void> => {
  const config = { migrationsFolder: MIGRATIONS_DIR }
  // `Db` erases the driver, and each migrator only accepts its own database class; `kind` records
  // which one `createDb` built, so narrowing here keeps the shared type clean for every caller.
  if (handle.kind === 'pglite') {
    await migratePglite(handle.db as PgliteDatabase<typeof schema>, config)
  } else {
    await migrateNodePg(handle.db as NodePgDatabase<typeof schema>, config)
  }
  await assertBtreeGist(handle.db)
}
