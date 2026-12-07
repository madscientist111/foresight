import type { Db } from '../db/client.js'
import { earliestCurrentVersionStart } from '../db/queries/employee_versions.queries.js'
import { listEmployees } from '../db/queries/employees.queries.js'
import { countJobsForCompany, insertRecomputeJobs } from '../db/queries/recompute_jobs.queries.js'
import type { Clock } from '../lib/clock.js'
import { uuidv7 } from '../lib/uuid.js'
import { chunk } from './worker.js'

// LLD Confirmed details 6: 500 employees per batch job.
const DEFAULT_BATCH_SIZE = 500

// Code-unit order (never localeCompare) keeps the batch order reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

export type StartupDeps = {
  db: Db
  clock: Clock
  companyIds: readonly string[]
  batchSize?: number
}

/**
 * Queues the first Recompute of a database that has never run one. The seed writes inputs only, so
 * on the first start everyone is resolved from the earliest employee version. A company that has
 * any job already needs nothing: a queued job left behind by a crash is drained as it is.
 */
export const enqueueStartupJobs = async (deps: StartupDeps): Promise<string[]> => {
  const { db, clock, companyIds } = deps
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE
  const created: string[] = []

  for (const companyId of companyIds) {
    if ((await countJobsForCompany(db, companyId)) > 0) continue

    const from = await earliestCurrentVersionStart(db, companyId)
    if (from === null) continue

    const ids = (await listEmployees(db, companyId))
      .map((employee) => employee.id)
      .toSorted(compareStrings)
    if (ids.length === 0) continue

    const now = clock.now()
    const rows = chunk(ids, batchSize).map((batch) => ({
      id: uuidv7(),
      scope: { type: 'employees' as const, ids: batch, from },
      scopeKey: null,
      batchOf: null,
      causeEventId: null,
      status: 'queued' as const,
      attempts: 0,
      runAfter: now,
    }))

    const inserted = await insertRecomputeJobs(db, companyId, rows)
    created.push(...inserted.map((job) => job.id))
  }

  return created
}
