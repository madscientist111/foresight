import type {
  CategoryDefaultList,
  CategoryDefaultView,
  CreateCategoryDefaultBody,
  CreateCategoryDefaultResponse,
} from '@foresight/contracts'
import { withDbErrors } from '../api/db-errors.js'
import type { Db } from '../db/client.js'
import type { getCategoryById } from '../db/queries/categories.queries.js'
import type {
  insertCategoryDefault,
  listCurrentDefaultsForCategory,
  supersedeCategoryDefaults,
} from '../db/queries/category_defaults.queries.js'
import type { getPolicyById } from '../db/queries/policies.queries.js'
import type { Category, CategoryDefault, Policy } from '../db/schema/index.js'
import { inTransaction } from '../db/tx.js'
import type { Clock } from '../lib/clock.js'
import { uuidv7 } from '../lib/uuid.js'
import { jobFrom } from './changed-from.js'
import { catJob } from './jobs.js'
import type { RecordChange } from './record-change.js'
import { spliceRange } from './splice.js'

export type CategoryDefaultServiceDeps = {
  db: Db
  clock: Clock
  recordChange: RecordChange
  getCategoryById: typeof getCategoryById
  getPolicyById: typeof getPolicyById
  insertCategoryDefault: typeof insertCategoryDefault
  listCurrentDefaultsForCategory: typeof listCurrentDefaultsForCategory
  supersedeCategoryDefaults: typeof supersedeCategoryDefaults
}

export type CategoryDefaultActor = { id: string }

/** The response and audit shape of a default: instants become ISO strings. */
const toDefault = (row: CategoryDefault): CategoryDefaultView => ({
  id: row.id,
  categoryId: row.categoryId,
  policyId: row.policyId,
  validFrom: row.validFrom,
  validTo: row.validTo,
  recordedAt: row.recordedAt.toISOString(),
  supersededAt: row.supersededAt === null ? null : row.supersededAt.toISOString(),
})

/**
 * Category defaults: the policy a `one` category falls back to when no rule gives one. A new range
 * is spliced over the current defaults instead of edited in place, so "the default changes from 1
 * Mar" keeps the days before 1 Mar on the old policy. Every write supersedes, inserts the pieces
 * that survive outside the new range, writes one audit event and queues one `cat:` recompute in the
 * same transaction.
 */
export const createCategoryDefaultService = (deps: CategoryDefaultServiceDeps) => {
  const getCategory = (companyId: string, id: string): Promise<Category | undefined> =>
    deps.getCategoryById(deps.db, companyId, id)

  const getPolicy = (companyId: string, id: string): Promise<Policy | undefined> =>
    deps.getPolicyById(deps.db, companyId, id)

  const listDefaults = async (input: {
    companyId: string
    categoryId: string
  }): Promise<CategoryDefaultList> => {
    const rows = await deps.listCurrentDefaultsForCategory(
      deps.db,
      input.companyId,
      input.categoryId,
    )
    return { items: rows.map(toDefault) }
  }

  const setDefault = async (input: {
    companyId: string
    actor: CategoryDefaultActor
    category: Category
    body: CreateCategoryDefaultBody
  }): Promise<CreateCategoryDefaultResponse> => {
    const now = deps.clock.now()
    const today = deps.clock.today()
    const range = { validFrom: input.body.validFrom, validTo: input.body.validTo ?? null }

    return withDbErrors(() =>
      inTransaction(deps.db, async (tx) => {
        const current = await deps.listCurrentDefaultsForCategory(
          tx,
          input.companyId,
          input.category.id,
        )
        const splice = spliceRange(current, range)
        const insert = (policyId: string, piece: { validFrom: string; validTo: string | null }) =>
          deps.insertCategoryDefault(tx, input.companyId, {
            id: uuidv7(),
            categoryId: input.category.id,
            policyId,
            validFrom: piece.validFrom,
            validTo: piece.validTo,
            recordedAt: now,
            supersededAt: null,
            createdBy: input.actor.id,
            createdAt: now,
            updatedAt: now,
          })

        await deps.supersedeCategoryDefaults(
          tx,
          input.companyId,
          splice.supersede.map((row) => row.id),
          now,
        )

        // The days of a superseded row outside the new range survive as fresh rows that copy its
        // policy, then the new range itself is written.
        const pieces: CategoryDefault[] = []
        for (const piece of splice.pieces) {
          pieces.push(await insert(piece.source.policyId, piece))
        }
        const row = await insert(input.body.policyId, range)
        const inserted = [...pieces, row]

        const { jobIds } = await deps.recordChange(tx, input.companyId, {
          actor: input.actor,
          entityType: 'category',
          entityId: input.category.id,
          action: 'category.default_set',
          before: { defaults: splice.supersede.map(toDefault) },
          after: { defaults: inserted.map(toDefault) },
          jobs: [catJob(input.category.id, jobFrom([range.validFrom], today))],
          now,
        })
        const jobId = jobIds[0]
        if (jobId === undefined) throw new Error('a category default write queued no job')

        return { default: toDefault(row), jobId }
      }),
    )
  }

  return { getCategory, getPolicy, listDefaults, setDefault }
}

export type CategoryDefaultService = ReturnType<typeof createCategoryDefaultService>
