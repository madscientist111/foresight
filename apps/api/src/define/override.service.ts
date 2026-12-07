import type {
  CreateOverrideBody,
  CreateOverrideResponse,
  EmployeeOverridesQuery,
  OverrideList,
  OverrideView,
  PatchOverrideBody,
  PatchOverrideResponse,
} from '@foresight/contracts'
import { withDbErrors } from '../api/db-errors.js'
import { internalError, unprocessable } from '../api/errors.js'
import type { Db } from '../db/client.js'
import type { getCategoryById } from '../db/queries/categories.queries.js'
import type { getEmployeeById } from '../db/queries/employees.queries.js'
import type {
  getCurrentOverrideById,
  insertOverride,
  listCurrentOverridesForEmployee,
  supersedeOverrides,
} from '../db/queries/overrides.queries.js'
import type { getPolicyById } from '../db/queries/policies.queries.js'
import type { Category, Employee, Override, Policy } from '../db/schema/index.js'
import { inTransaction } from '../db/tx.js'
import type { Clock } from '../lib/clock.js'
import { uuidv7 } from '../lib/uuid.js'
import { changedFrom, jobFrom, type Dated } from './changed-from.js'
import { empJob } from './jobs.js'
import type { RecordChange } from './record-change.js'

export type OverrideServiceDeps = {
  db: Db
  clock: Clock
  recordChange: RecordChange
  getEmployeeById: typeof getEmployeeById
  getPolicyById: typeof getPolicyById
  getCategoryById: typeof getCategoryById
  insertOverride: typeof insertOverride
  getCurrentOverrideById: typeof getCurrentOverrideById
  supersedeOverrides: typeof supersedeOverrides
  listCurrentOverridesForEmployee: typeof listCurrentOverridesForEmployee
}

export type OverrideActor = { id: string }

/** What a create body names besides the range: the policy and the category copied from it. */
export type OverrideCreateRefs = { policy: Policy; category: Category }

/** The response and audit shape of an override: instants become ISO strings. */
const toOverride = (row: Override): OverrideView => ({
  id: row.id,
  employeeId: row.employeeId,
  policyId: row.policyId,
  categoryId: row.categoryId,
  kind: row.kind,
  validFrom: row.validFrom,
  validTo: row.validTo,
  reason: row.reason,
  recordedAt: row.recordedAt.toISOString(),
  supersededAt: row.supersededAt === null ? null : row.supersededAt.toISOString(),
})

// What `changedFrom` compares: the range plus the row identity that makes it one override.
const dated = (row: Override): Dated => ({
  validFrom: row.validFrom,
  validTo: row.validTo,
  content: { employeeId: row.employeeId, policyId: row.policyId, kind: row.kind },
})

/**
 * Overrides: HR's per-person exception to the rules, a pin (always give this policy) or a block
 * (never give it). Every write supersedes rather than edits, writes one audit event and queues one
 * `emp:` recompute in the same transaction, so the employee's assignments are rewritten from the
 * day the override changed.
 */
export const createOverrideService = (deps: OverrideServiceDeps) => {
  const getEmployee = (companyId: string, id: string): Promise<Employee | undefined> =>
    deps.getEmployeeById(deps.db, companyId, id)

  const getCurrentOverride = (companyId: string, id: string): Promise<Override | undefined> =>
    deps.getCurrentOverrideById(deps.db, companyId, id)

  /**
   * The rows a create body names, in the order HR learns what is wrong with them: the employee, the
   * policy, the policy's liveness and finally whether a block is allowed in its category.
   */
  const createRefs = async (
    companyId: string,
    body: CreateOverrideBody,
  ): Promise<OverrideCreateRefs> => {
    const employee = await deps.getEmployeeById(deps.db, companyId, body.employeeId)
    if (employee === undefined) {
      throw unprocessable('unknown_reference', 'the employee does not exist in this company', [
        { path: 'body.employeeId', message: 'no employee with that id in this company' },
      ])
    }

    const policy = await deps.getPolicyById(deps.db, companyId, body.policyId)
    if (policy === undefined) {
      throw unprocessable('unknown_reference', 'the policy does not exist in this company', [
        { path: 'body.policyId', message: 'no policy with that id in this company' },
      ])
    }

    if (policy.archivedAt !== null) throw unprocessable('policy_archived', 'the policy is archived')

    const category = await deps.getCategoryById(deps.db, companyId, policy.categoryId)
    // The policy's category is a foreign key, so only a broken database can get here.
    if (category === undefined) throw internalError()

    if (body.kind === 'block' && category.cardinality === 'one') {
      throw unprocessable(
        'block_on_one_category',
        'a block is only allowed in a category that holds several policies',
        [
          {
            path: 'body.kind',
            message: 'a block is only allowed in a category that holds several policies',
          },
        ],
      )
    }

    return { policy, category }
  }

  const createOverride = async (input: {
    companyId: string
    actor: OverrideActor
    body: CreateOverrideBody
    refs: OverrideCreateRefs
  }): Promise<CreateOverrideResponse> => {
    const now = deps.clock.now()
    const today = deps.clock.today()

    return withDbErrors(() =>
      inTransaction(deps.db, async (tx) => {
        const row = await deps.insertOverride(tx, input.companyId, {
          id: uuidv7(),
          employeeId: input.body.employeeId,
          policyId: input.refs.policy.id,
          categoryId: input.refs.category.id,
          single: input.refs.category.cardinality === 'one',
          kind: input.body.kind,
          validFrom: input.body.validFrom,
          validTo: input.body.validTo ?? null,
          reason: input.body.reason,
          createdBy: input.actor.id,
          recordedAt: now,
          supersededAt: null,
          createdAt: now,
          updatedAt: now,
        })
        const override = toOverride(row)

        const { jobIds } = await deps.recordChange(tx, input.companyId, {
          actor: input.actor,
          entityType: 'override',
          entityId: row.id,
          action: 'override.created',
          before: null,
          after: override,
          jobs: [empJob(row.employeeId, jobFrom([row.validFrom], today))],
          now,
        })
        const jobId = jobIds[0]
        if (jobId === undefined) throw new Error('an override create queued no job')

        return { override, jobId }
      }),
    )
  }

  const patchOverride = async (input: {
    companyId: string
    actor: OverrideActor
    override: Override
    body: PatchOverrideBody
  }): Promise<PatchOverrideResponse> => {
    // A repeat of the stored end changes nothing: no second row, event or job.
    if (input.body.validTo === input.override.validTo) {
      return { override: toOverride(input.override), jobId: null }
    }

    const now = deps.clock.now()
    const today = deps.clock.today()

    return withDbErrors(() =>
      inTransaction(deps.db, async (tx) => {
        await deps.supersedeOverrides(tx, input.companyId, [input.override.id], now)

        const row = await deps.insertOverride(tx, input.companyId, {
          id: uuidv7(),
          employeeId: input.override.employeeId,
          policyId: input.override.policyId,
          categoryId: input.override.categoryId,
          single: input.override.single,
          kind: input.override.kind,
          validFrom: input.override.validFrom,
          validTo: input.body.validTo,
          reason: input.override.reason,
          createdBy: input.actor.id,
          recordedAt: now,
          supersededAt: null,
          createdAt: now,
          updatedAt: now,
        })
        const override = toOverride(row)
        const from = jobFrom([changedFrom(dated(input.override), dated(row))], today)

        const { jobIds } = await deps.recordChange(tx, input.companyId, {
          actor: input.actor,
          entityType: 'override',
          entityId: row.id,
          action: 'override.changed',
          before: toOverride(input.override),
          after: override,
          jobs: [empJob(row.employeeId, from)],
          now,
        })
        const jobId = jobIds[0]
        if (jobId === undefined) throw new Error('an override change queued no job')

        return { override, jobId }
      }),
    )
  }

  /** The employee's overrides still in force today, or the whole current set when asked for it. */
  const listOverrides = async (input: {
    companyId: string
    employeeId: string
    query: EmployeeOverridesQuery
  }): Promise<OverrideList> => {
    const today = deps.clock.today()
    const rows = await deps.listCurrentOverridesForEmployee(
      deps.db,
      input.companyId,
      input.employeeId,
    )
    const live =
      input.query.includeEnded === true
        ? rows
        : rows.filter((row) => row.validTo === null || row.validTo > today)

    return { items: live.map(toOverride) }
  }

  return {
    getEmployee,
    getCurrentOverride,
    createRefs,
    createOverride,
    patchOverride,
    listOverrides,
  }
}

export type OverrideService = ReturnType<typeof createOverrideService>
