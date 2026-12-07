import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite'
import { Pool } from 'pg'
import * as schema from './schema/index.js'

export type DbKind = 'pglite' | 'postgres'

/**
 * One Drizzle Postgres handle that both drivers satisfy. Query modules, services and routes
 * import only this type, so they never depend on the active driver.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

export type DbHandle = {
  db: Db
  kind: DbKind
  close: () => Promise<void>
}

const createPgliteHandle = async (dataDir: string | undefined): Promise<DbHandle> => {
  // PGlite 0.6.1 drops the options when the first argument is an explicit `undefined`, so the
  // no-data-dir (in-memory) case uses the options-only constructor.
  const client = dataDir
    ? new PGlite(dataDir, { extensions: { btree_gist } })
    : new PGlite({ extensions: { btree_gist } })
  await client.waitReady
  const db = drizzlePglite(client, { schema })
  return {
    db,
    kind: 'pglite',
    close: () => client.close(),
  }
}

const createPostgresHandle = async (connectionString: string): Promise<DbHandle> => {
  const pool = new Pool({ connectionString })
  const db = drizzleNodePg(pool, { schema })
  return {
    db,
    kind: 'postgres',
    close: () => pool.end(),
  }
}

/** Real Postgres when `databaseUrl` is set, otherwise an in-memory (or on-disk) PGlite. */
export const createDb = async (opts: {
  databaseUrl?: string
  pgliteDataDir?: string
}): Promise<DbHandle> =>
  opts.databaseUrl ? createPostgresHandle(opts.databaseUrl) : createPgliteHandle(opts.pgliteDataDir)
