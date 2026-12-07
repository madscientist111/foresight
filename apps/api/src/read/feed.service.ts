/**
 * The change feed: what Recompute committed, in commit order (behind a short visibility lag so a
 * still-committing transaction can never be skipped), and the notices of one day, fully named.
 */
import type {
  ChangeFeedItem,
  ChangeFeedPage,
  ChangeFeedQuery,
  NamedPolicy,
  Notice,
  NoticePage,
  NoticesQuery,
} from '@foresight/contracts'
import type { Db } from '../db/client.js'
import { listCategories } from '../db/queries/categories.queries.js'
import {
  listChangesOnDatePage,
  listVisibleChangesAfter,
} from '../db/queries/assignment_changes.queries.js'
import { listEmployeesByIds } from '../db/queries/employees.queries.js'
import { listPoliciesForCompany } from '../db/queries/policies.queries.js'
import type { AssignmentChange } from '../db/schema/index.js'
import type { Clock } from '../lib/clock.js'

/**
 * How long a change row stays hidden after it was written. A row is only served once every earlier
 * row of the same feed is committed and visible, which the query's watermark enforces.
 */
export const FEED_LAG_MS = 30_000

export type FeedQueries = {
  assignmentChange: {
    listVisibleChangesAfter: typeof listVisibleChangesAfter
    listChangesOnDatePage: typeof listChangesOnDatePage
  }
  employee: { listEmployeesByIds: typeof listEmployeesByIds }
  category: { listCategories: typeof listCategories }
  policy: { listPoliciesForCompany: typeof listPoliciesForCompany }
}

export type FeedDeps = { db: Db; clock: Clock; queries: FeedQueries }

const changeItemOf = (row: AssignmentChange): ChangeFeedItem => ({
  seq: row.seq,
  employeeId: row.employeeId,
  categoryId: row.categoryId,
  effectiveDate: row.effectiveDate,
  before: row.before,
  after: row.after,
  createdAt: row.createdAt.toISOString(),
})

const namedPolicies = (
  policyIds: readonly string[],
  names: ReadonlyMap<string, string>,
): NamedPolicy[] =>
  policyIds.map((policyId) => ({ policyId, name: names.get(policyId) ?? policyId }))

export const createFeedService = (deps: FeedDeps) => {
  const { db, clock, queries } = deps

  // `nextCursor` stays on the last seq the caller has seen, so an empty poll asks for the same
  // page again instead of skipping the rows that arrive next.
  const changesPage = async (
    companyId: string,
    query: ChangeFeedQuery,
  ): Promise<ChangeFeedPage> => {
    const afterSeq = Number(query.cursor ?? '0')
    const visibleBefore = new Date(clock.now().getTime() - FEED_LAG_MS)

    const rows = await queries.assignmentChange.listVisibleChangesAfter(db, companyId, {
      afterSeq,
      visibleBefore,
      employeeId: query.employeeId,
      categoryId: query.categoryId,
      limit: query.limit,
    })
    const last = rows[rows.length - 1]

    return {
      items: rows.map(changeItemOf),
      nextCursor: last === undefined ? (query.cursor ?? '0') : String(last.seq),
    }
  }

  const noticesPage = async (companyId: string, query: NoticesQuery): Promise<NoticePage> => {
    const date = query.date ?? clock.today()
    const rows = await queries.assignmentChange.listChangesOnDatePage(db, companyId, {
      date,
      afterSeq: query.cursor === undefined ? undefined : Number(query.cursor),
      limit: query.limit,
    })
    // The query asks for one row beyond the page: its presence is what says a next page exists.
    const page = rows.slice(0, query.limit)
    const last = page[page.length - 1]

    const [employees, categories, policies] = await Promise.all([
      queries.employee.listEmployeesByIds(db, companyId, [
        ...new Set(page.map((row) => row.employeeId)),
      ]),
      queries.category.listCategories(db, companyId),
      queries.policy.listPoliciesForCompany(db, companyId),
    ])
    const namesByEmployee = new Map(employees.map((row) => [row.id, row.fullName]))
    const namesByCategory = new Map(categories.map((row) => [row.id, row.name]))
    const policyNames = new Map(policies.map((row) => [row.id, row.name]))

    return {
      date,
      items: page.map((row): Notice => ({
        seq: row.seq,
        employeeId: row.employeeId,
        fullName: namesByEmployee.get(row.employeeId) ?? row.employeeId,
        categoryId: row.categoryId,
        categoryName: namesByCategory.get(row.categoryId) ?? row.categoryId,
        effectiveDate: row.effectiveDate,
        before: namedPolicies(row.before, policyNames),
        after: namedPolicies(row.after, policyNames),
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor: rows.length > query.limit && last !== undefined ? String(last.seq) : null,
    }
  }

  return { changesPage, noticesPage }
}

export type FeedService = ReturnType<typeof createFeedService>
