import type { Auth } from '../../src/auth/auth.js'
import { createBuilders } from '../../src/db/builders.js'
import { insertRecomputeJob } from '../../src/db/queries/recompute_jobs.queries.js'
import type { RecomputeJob } from '../../src/db/schema/index.js'
import type { Executor } from '../../src/db/types.js'
import { uuidv7 } from '../../src/lib/uuid.js'

export type {
  Builders,
  CategoryRef,
  CompanyRef,
  ConditionSpec,
  ConditionValue,
  EmployeeAttrs,
  EmployeeVersionSpec,
  PolicyRef,
  RuleVersionSpec,
} from '../../src/db/builders.js'

/** The pinned demo clock, so fixture rows never depend on the wall clock. */
const DEFAULT_NOW = new Date('2026-12-06T12:00:00Z')

/** The three scope shapes the LLD allows on `recompute_jobs.scope`; readonly so `as const` fits. */
export type JobScope =
  | { type: 'employees'; ids: readonly string[]; from: string }
  | { type: 'rule'; ruleId: string; from: string }
  | { type: 'cat'; categoryId: string; from: string }

/** Everything a test may want to change about a job, including building a stuck `running` one. */
export type JobOptions = {
  runAfter?: Date
  scopeKey?: string | null
  status?: RecomputeJob['status']
  attempts?: number
  lockedAt?: Date | null
  lockedBy?: string | null
  causeEventId?: string | null
  batchOf?: string | null
  error?: string | null
}

/** Only the scopes that name one entity get a scope key; a multi-employee batch has none. */
const scopeKeyOf = (scope: JobScope): string | null => {
  switch (scope.type) {
    case 'employees': {
      const [only] = scope.ids
      return scope.ids.length === 1 && only !== undefined ? `emp:${only}` : null
    }
    case 'rule':
      return `rule:${scope.ruleId}`
    case 'cat':
      return `cat:${scope.categoryId}`
  }
}

/**
 * Builders for one test file: fresh ids, a fixed `recorded_at`, writes through the query modules.
 * `job` writes one recompute_jobs row directly, so a test can build any job state it needs.
 */
export const createFixtures = (ex: Executor, opts: { now?: Date; auth?: Auth } = {}) => {
  const now = opts.now ?? DEFAULT_NOW
  const builders = createBuilders(ex, { ...opts, now })

  const job = async (
    co: { companyId: string },
    scope: JobScope,
    jobOpts: JobOptions = {},
  ): Promise<RecomputeJob> =>
    insertRecomputeJob(ex, co.companyId, {
      id: uuidv7(),
      scope,
      scopeKey: jobOpts.scopeKey === undefined ? scopeKeyOf(scope) : jobOpts.scopeKey,
      causeEventId: jobOpts.causeEventId ?? null,
      status: jobOpts.status ?? 'queued',
      attempts: jobOpts.attempts ?? 0,
      runAfter: jobOpts.runAfter ?? now,
      lockedAt: jobOpts.lockedAt ?? null,
      lockedBy: jobOpts.lockedBy ?? null,
      batchOf: jobOpts.batchOf ?? null,
      error: jobOpts.error ?? null,
    })

  return { ...builders, job }
}

/** Everything a test file gets from `createFixtures`: the builders plus the job helper. */
export type Fixtures = ReturnType<typeof createFixtures>
