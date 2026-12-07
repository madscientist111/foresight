/**
 * Only `src/recompute/` may import the writers in this file (AGENTS.md convention 9).
 */
import { and, asc, desc, eq, gt, gte, lt, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import {
  assignmentChanges,
  type AssignmentChange,
  type NewAssignmentChange,
} from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertAssignmentChange = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewAssignmentChange, 'companyId' | 'seq'>,
): Promise<AssignmentChange> => {
  const rows = await ex
    .insert(assignmentChanges)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getAssignmentChangeBySeq = async (
  ex: Executor,
  companyId: string,
  seq: number,
): Promise<AssignmentChange | undefined> => {
  const rows = await ex
    .select()
    .from(assignmentChanges)
    .where(and(eq(assignmentChanges.companyId, companyId), eq(assignmentChanges.seq, seq)))
    .limit(1)
  return rows[0]
}

export const listChangesForEmployee = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
): Promise<AssignmentChange[]> =>
  ex
    .select()
    .from(assignmentChanges)
    .where(
      and(eq(assignmentChanges.companyId, companyId), eq(assignmentChanges.employeeId, employeeId)),
    )
    .orderBy(asc(assignmentChanges.seq))

export const assignmentChangeQueries = {
  insertAssignmentChange,
  getAssignmentChangeBySeq,
  listChangesForEmployee,
}

// ---------------------------------------------------------------------------------------------
// Recompute writers (Step 6). Only `src/recompute/` may import them (AGENTS.md convention 9).
// ---------------------------------------------------------------------------------------------

/** The change rows of one Recompute write; nothing is written for an empty list. */
export const insertAssignmentChanges = async (
  ex: Executor,
  companyId: string,
  rows: Omit<NewAssignmentChange, 'companyId' | 'seq'>[],
): Promise<void> => {
  if (rows.length === 0) return

  await ex.insert(assignmentChanges).values(rows.map((row) => ({ ...row, companyId })))
}

/** Every change of the company in feed order (tests and the spike read it). */
export const listChangesForCompany = async (
  ex: Executor,
  companyId: string,
): Promise<AssignmentChange[]> =>
  ex
    .select()
    .from(assignmentChanges)
    .where(eq(assignmentChanges.companyId, companyId))
    .orderBy(asc(assignmentChanges.seq))

/** The Step 6 Recompute writer's change queries, grouped so a service can take them as one. */
export const recomputeAssignmentChangeQueries = {
  insertAssignmentChanges,
  listChangesForCompany,
}

// ---------------------------------------------------------------------------------------------
// Read and audit queries (Step 7). They only read; the writers above stay with Recompute.
// ---------------------------------------------------------------------------------------------

export type VisibleChangesOptions = {
  afterSeq: number
  visibleBefore: Date
  employeeId?: string
  categoryId?: string
  limit: number
}

/**
 * The filter a feed consumer asks for: the company, everything after its cursor and the optional
 * employee and category narrowing. `created` adds the extra time condition of the caller.
 */
const feedConditions = (
  companyId: string,
  opts: VisibleChangesOptions,
  created: SQL | undefined,
): (SQL | undefined)[] => [
  eq(assignmentChanges.companyId, companyId),
  gt(assignmentChanges.seq, opts.afterSeq),
  opts.employeeId === undefined ? undefined : eq(assignmentChanges.employeeId, opts.employeeId),
  opts.categoryId === undefined ? undefined : eq(assignmentChanges.categoryId, opts.categoryId),
  created,
]

/**
 * A page of the change feed under the watermark rule: a visible row is only returned when no
 * row of the same feed that is not visible yet has a smaller seq. Without it a late commit
 * would hand the consumer a later row first and the earlier one would never be asked for again.
 */
export const listVisibleChangesAfter = async (
  ex: Executor,
  companyId: string,
  opts: VisibleChangesOptions,
): Promise<AssignmentChange[]> => {
  const watermark = sql`(
    select min(${assignmentChanges.seq})
    from ${assignmentChanges}
    where ${and(
      ...feedConditions(companyId, opts, gte(assignmentChanges.createdAt, opts.visibleBefore)),
    )}
  )`

  return ex
    .select()
    .from(assignmentChanges)
    .where(
      and(
        ...feedConditions(companyId, opts, undefined),
        lt(assignmentChanges.createdAt, opts.visibleBefore),
        // No invisible row in this feed: the watermark is absent (null -> no bound) or larger.
        sql`${assignmentChanges.seq} < coalesce(${watermark}, 9223372036854775807)`,
      ),
    )
    .orderBy(asc(assignmentChanges.seq))
    .limit(opts.limit)
}

/** The changes that took effect on `date`, in seq order; the caller asks for `limit + 1`. */
export const listChangesOnDatePage = async (
  ex: Executor,
  companyId: string,
  opts: { date: string; afterSeq?: number; limit: number },
): Promise<AssignmentChange[]> =>
  ex
    .select()
    .from(assignmentChanges)
    .where(
      and(
        eq(assignmentChanges.companyId, companyId),
        eq(assignmentChanges.effectiveDate, opts.date),
        opts.afterSeq === undefined ? undefined : gt(assignmentChanges.seq, opts.afterSeq),
      ),
    )
    .orderBy(asc(assignmentChanges.seq))
    .limit(opts.limit + 1)

/** Every change of one employee (and category, when given), newest first. */
export const listChangeHistory = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
  categoryId?: string,
): Promise<AssignmentChange[]> =>
  ex
    .select()
    .from(assignmentChanges)
    .where(
      and(
        eq(assignmentChanges.companyId, companyId),
        eq(assignmentChanges.employeeId, employeeId),
        categoryId === undefined ? undefined : eq(assignmentChanges.categoryId, categoryId),
      ),
    )
    .orderBy(desc(assignmentChanges.seq))

/** The Step 7 read queries, grouped so a service can take them as one dependency. */
export const readAssignmentChangeQueries = {
  listVisibleChangesAfter,
  listChangesOnDatePage,
  listChangeHistory,
}
