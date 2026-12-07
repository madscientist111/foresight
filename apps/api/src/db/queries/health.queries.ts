import { sql } from 'drizzle-orm'
import type { Db } from '../client.js'

/** Cheapest round trip that proves the database answers; used by the health check. */
export const pingDb = async (db: Db): Promise<void> => {
  await db.execute(sql`select 1`)
}
