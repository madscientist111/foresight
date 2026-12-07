import { and, asc, eq, sql } from 'drizzle-orm'
import { nightlyRuns, organization, type NewNightlyRun, type NightlyRun } from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertNightlyRun = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewNightlyRun, 'companyId'>,
): Promise<NightlyRun> => {
  const rows = await ex
    .insert(nightlyRuns)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getNightlyRun = async (
  ex: Executor,
  companyId: string,
  runDate: string,
): Promise<NightlyRun | undefined> => {
  const rows = await ex
    .select()
    .from(nightlyRuns)
    .where(and(eq(nightlyRuns.companyId, companyId), eq(nightlyRuns.runDate, runDate)))
    .limit(1)
  return rows[0]
}

export const nightlyRunQueries = { insertNightlyRun, getNightlyRun }

// ---------------------------------------------------------------------------------------------
// Nightly run lookups (Step 8). Two of them are cross-company: the run itself serves one company,
// but the scheduler that decides who is behind enumerates every company, so it cannot be scoped.
// ---------------------------------------------------------------------------------------------

/**
 * Serialises nightly runs of one company: two runs that discover the same boundaries must not both
 * enqueue. The lock is transactional, so it is released when the run's transaction ends.
 */
export const lockNightlyForCompany = async (ex: Executor, companyId: string): Promise<void> => {
  await ex.execute(sql`select pg_advisory_xact_lock(hashtext(${'nightly:' + companyId}))`)
}

/** The latest run date the company has recorded, or null when it has never run. */
export const getLastNightlyRunDate = async (
  ex: Executor,
  companyId: string,
): Promise<string | null> => {
  const rows = await ex
    .select({ last: sql<string | null>`max(${nightlyRuns.runDate})` })
    .from(nightlyRuns)
    .where(eq(nightlyRuns.companyId, companyId))
  return rows[0]?.last ?? null
}

/** One row per run date; an empty list writes nothing. */
export const insertNightlyRuns = async (
  ex: Executor,
  companyId: string,
  rows: Omit<NewNightlyRun, 'companyId'>[],
): Promise<NightlyRun[]> => {
  if (rows.length === 0) return []

  return ex
    .insert(nightlyRuns)
    .values(rows.map((row) => ({ ...row, companyId })))
    .returning()
}

/** Every run the company has recorded, oldest first. */
export const listNightlyRunsForCompany = async (
  ex: Executor,
  companyId: string,
): Promise<NightlyRun[]> =>
  ex
    .select()
    .from(nightlyRuns)
    .where(eq(nightlyRuns.companyId, companyId))
    .orderBy(asc(nightlyRuns.runDate))

/**
 * Cross-company: the scheduler serves every company, so this query has no companyId. Every
 * organization with the last date it ran, or null when it never has.
 */
export const listCompaniesForNightly = async (
  ex: Executor,
): Promise<{ companyId: string; timezone: string; lastRunDate: string | null }[]> =>
  ex
    .select({
      companyId: organization.id,
      timezone: organization.timezone,
      lastRunDate: sql<string | null>`max(${nightlyRuns.runDate})`,
    })
    .from(organization)
    .leftJoin(nightlyRuns, eq(nightlyRuns.companyId, organization.id))
    .groupBy(organization.id)
    .orderBy(asc(organization.id))
