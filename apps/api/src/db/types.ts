import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type * as schema from './schema/index.js'

/** A Drizzle handle or an open transaction on either driver; every query takes one as its first argument. */
export type Executor = PgDatabase<PgQueryResultHKT, typeof schema>
