import { eq, sql } from 'drizzle-orm'
import { user } from '../schema/index.js'
import type { Executor } from '../types.js'

/** A better-auth user. Users are global: a membership ties one to a company. */
export type User = typeof user.$inferSelect

export const getUserById = async (ex: Executor, id: string): Promise<User | undefined> => {
  const rows = await ex.select().from(user).where(eq(user.id, id)).limit(1)
  return rows[0]
}

/** Case-insensitive on the stored address, so `Sam@Acme.test` finds the lower-cased row. */
export const getUserByEmail = async (ex: Executor, email: string): Promise<User | undefined> => {
  const rows = await ex
    .select()
    .from(user)
    .where(sql`lower(${user.email}) = ${email.toLowerCase()}`)
    .limit(1)
  return rows[0]
}

export const userQueries = { getUserById, getUserByEmail }
