import { and, eq } from 'drizzle-orm'
import { nightlyRuns, type NewNightlyRun, type NightlyRun } from '../schema/index.js'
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
