import { eq } from 'drizzle-orm'
import { organization } from '../schema/index.js'
import type { Executor } from '../types.js'

/** The better-auth organization row: the company every other row is scoped by. */
export type Organization = typeof organization.$inferSelect

/** better-auth writes `created_at` itself; seeded and fixture companies take it from the clock. */
export const insertOrganization = async (
  ex: Executor,
  companyId: string,
  row: { name: string; slug: string; timezone: string; now: Date },
): Promise<Organization> => {
  const rows = await ex
    .insert(organization)
    .values({
      id: companyId,
      name: row.name,
      slug: row.slug,
      timezone: row.timezone,
      createdAt: row.now,
      updatedAt: row.now,
    })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getOrganizationById = async (
  ex: Executor,
  companyId: string,
): Promise<Organization | undefined> => {
  const rows = await ex.select().from(organization).where(eq(organization.id, companyId)).limit(1)
  return rows[0]
}

export const organizationQueries = { insertOrganization, getOrganizationById }
