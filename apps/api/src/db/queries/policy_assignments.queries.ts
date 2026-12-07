/**
 * Only `src/recompute/` may import the writers in this file (AGENTS.md convention 9).
 */
import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import {
  employees,
  policyAssignments,
  type NewPolicyAssignment,
  type PolicyAssignment,
} from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern, touch } from './helpers.js'

export const insertPolicyAssignment = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewPolicyAssignment, 'companyId'>,
): Promise<PolicyAssignment> => {
  const rows = await ex
    .insert(policyAssignments)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getPolicyAssignmentById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<PolicyAssignment | undefined> => {
  const rows = await ex
    .select()
    .from(policyAssignments)
    .where(and(eq(policyAssignments.companyId, companyId), eq(policyAssignments.id, id)))
    .limit(1)
  return rows[0]
}

export const listAssignmentsForEmployee = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
): Promise<PolicyAssignment[]> =>
  ex
    .select()
    .from(policyAssignments)
    .where(
      and(eq(policyAssignments.companyId, companyId), eq(policyAssignments.employeeId, employeeId)),
    )
    .orderBy(
      asc(policyAssignments.categoryId),
      asc(policyAssignments.validFrom),
      asc(policyAssignments.id),
    )

export const policyAssignmentQueries = {
  insertPolicyAssignment,
  getPolicyAssignmentById,
  listAssignmentsForEmployee,
}

// ---------------------------------------------------------------------------------------------
// Recompute writers (Step 6). Only `src/recompute/` may import them (AGENTS.md convention 9).
// ---------------------------------------------------------------------------------------------

/**
 * One writer per employee. On PGlite (a single connection) it never contends, but it is still
 * issued so the same code is correct on Postgres with several workers.
 */
export const lockEmployeeForRecompute = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
): Promise<void> => {
  await ex.execute(
    sql`select pg_advisory_xact_lock(hashtext(${companyId} || ':' || ${employeeId}))`,
  )
}

/**
 * The employee's rows that reach `from`: a row ending exactly at `from` can still be extended, so
 * `valid_to >= from` rather than `>`.
 */
export const listAssignmentsFromDate = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
  from: string,
): Promise<PolicyAssignment[]> =>
  ex
    .select()
    .from(policyAssignments)
    .where(
      and(
        eq(policyAssignments.companyId, companyId),
        eq(policyAssignments.employeeId, employeeId),
        or(isNull(policyAssignments.validTo), gte(policyAssignments.validTo, from)),
      ),
    )
    .orderBy(
      asc(policyAssignments.categoryId),
      asc(policyAssignments.validFrom),
      asc(policyAssignments.id),
    )

export const insertPolicyAssignments = async (
  ex: Executor,
  companyId: string,
  rows: Omit<NewPolicyAssignment, 'companyId'>[],
): Promise<void> => {
  if (rows.length === 0) return

  await ex.insert(policyAssignments).values(rows.map((row) => ({ ...row, companyId })))
}

/**
 * Updates only the keys given: `validTo: null` clears the end date, an absent `reason` leaves the
 * stored one alone, and `jobId` always records the job that wrote the row.
 */
export const updatePolicyAssignment = async (
  ex: Executor,
  companyId: string,
  id: string,
  set: { validTo?: string | null; reason?: Record<string, unknown>; jobId: string },
  now: Date,
): Promise<void> => {
  const values: { jobId: string; validTo?: string | null; reason?: Record<string, unknown> } = {
    jobId: set.jobId,
  }
  if (set.validTo !== undefined) values.validTo = set.validTo
  if (set.reason !== undefined) values.reason = set.reason

  await ex
    .update(policyAssignments)
    .set(touch(values, now))
    .where(and(eq(policyAssignments.companyId, companyId), eq(policyAssignments.id, id)))
}

export const deletePolicyAssignments = async (
  ex: Executor,
  companyId: string,
  ids: string[],
): Promise<void> => {
  if (ids.length === 0) return

  await ex
    .delete(policyAssignments)
    .where(and(eq(policyAssignments.companyId, companyId), inArray(policyAssignments.id, ids)))
}

/** Everyone holding one of the policies on or after `from`; the rule/cat job's employee lookup. */
export const listEmployeeIdsHoldingPolicies = async (
  ex: Executor,
  companyId: string,
  policyIds: string[],
  from: string,
): Promise<string[]> => {
  if (policyIds.length === 0) return []

  const rows = await ex
    .selectDistinct({ employeeId: policyAssignments.employeeId })
    .from(policyAssignments)
    .where(
      and(
        eq(policyAssignments.companyId, companyId),
        inArray(policyAssignments.policyId, policyIds),
        or(isNull(policyAssignments.validTo), gt(policyAssignments.validTo, from)),
      ),
    )
    .orderBy(asc(policyAssignments.employeeId))
  return rows.map((row) => row.employeeId)
}

/** Every stored assignment of the company, ordered by employee then category (tests, the spike). */
export const listAssignmentsForCompany = async (
  ex: Executor,
  companyId: string,
): Promise<PolicyAssignment[]> =>
  ex
    .select()
    .from(policyAssignments)
    .where(eq(policyAssignments.companyId, companyId))
    .orderBy(
      asc(policyAssignments.employeeId),
      asc(policyAssignments.categoryId),
      asc(policyAssignments.validFrom),
      asc(policyAssignments.id),
    )

/** The Step 6 Recompute writer's queries, grouped so a service can take them as one dependency. */
export const recomputePolicyAssignmentQueries = {
  lockEmployeeForRecompute,
  listAssignmentsFromDate,
  insertPolicyAssignments,
  updatePolicyAssignment,
  deletePolicyAssignments,
  listEmployeeIdsHoldingPolicies,
  listAssignmentsForCompany,
}

// ---------------------------------------------------------------------------------------------
// Read and audit queries (Step 7). They only read; the writers above stay with Recompute.
// ---------------------------------------------------------------------------------------------

/** The stored rows of the asked employees that cover `date`, in one query. */
export const listAssignmentsCoveringDate = async (
  ex: Executor,
  companyId: string,
  employeeIds: readonly string[],
  date: string,
): Promise<PolicyAssignment[]> => {
  if (employeeIds.length === 0) return []

  return ex
    .select()
    .from(policyAssignments)
    .where(
      and(
        eq(policyAssignments.companyId, companyId),
        inArray(policyAssignments.employeeId, employeeIds),
        lte(policyAssignments.validFrom, date),
        or(isNull(policyAssignments.validTo), gt(policyAssignments.validTo, date)),
      ),
    )
    .orderBy(
      asc(policyAssignments.employeeId),
      asc(policyAssignments.categoryId),
      asc(policyAssignments.policyId),
      asc(policyAssignments.id),
    )
}

/** Every stored row of one employee (and category, when given), newest first. */
export const listAssignmentHistory = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
  categoryId?: string,
): Promise<PolicyAssignment[]> =>
  ex
    .select()
    .from(policyAssignments)
    .where(
      and(
        eq(policyAssignments.companyId, companyId),
        eq(policyAssignments.employeeId, employeeId),
        categoryId === undefined ? undefined : eq(policyAssignments.categoryId, categoryId),
      ),
    )
    .orderBy(desc(policyAssignments.validFrom), desc(policyAssignments.id))

/** One row of the policy holder list: the person, the stored assignment and its sort value. */
export type PolicyHolderRow = {
  employeeId: string
  fullName: string
  email: string
  source: 'rule' | 'override' | 'default'
  validFrom: string
  validTo: string | null
  sortKey: string
}

/** One page request: the policy, the date, the keyword, the sort, the keyset position, the size. */
export type PolicyHoldersPageOptions = {
  policyId: string
  date: string
  query?: string
  sortBy: 'fullName' | 'email'
  sortOrder: 'asc' | 'desc'
  cursor?: { value: string | number | null; id: string }
  limit: number
}

/**
 * One page of people holding the policy on `date`, joined with the person so it can be sorted and
 * searched by name or email. The exclusion constraint allows at most one row per employee here.
 */
export const listPolicyHoldersPage = async (
  ex: Executor,
  companyId: string,
  opts: PolicyHoldersPageOptions,
): Promise<PolicyHolderRow[]> => {
  const sortValue =
    opts.sortBy === 'email' ? sql<string>`${employees.email}` : sql<string>`${employees.fullName}`
  const direction = opts.sortOrder === 'asc' ? asc : desc

  return (
    ex
      .select({
        employeeId: policyAssignments.employeeId,
        fullName: employees.fullName,
        email: employees.email,
        source: policyAssignments.source,
        validFrom: policyAssignments.validFrom,
        validTo: policyAssignments.validTo,
        sortKey: sortValue,
      })
      .from(policyAssignments)
      .innerJoin(
        employees,
        and(eq(employees.id, policyAssignments.employeeId), eq(employees.companyId, companyId)),
      )
      .where(
        and(
          eq(policyAssignments.companyId, companyId),
          eq(policyAssignments.policyId, opts.policyId),
          lte(policyAssignments.validFrom, opts.date),
          or(isNull(policyAssignments.validTo), gt(policyAssignments.validTo, opts.date)),
          opts.query === undefined
            ? undefined
            : or(
                ilike(employees.fullName, likePattern(opts.query)),
                ilike(employees.email, likePattern(opts.query)),
              ),
          keysetAfter(sortValue, employees.id, opts.sortOrder, opts.cursor),
        ),
      )
      .orderBy(direction(sortValue), direction(employees.id))
      // One row beyond the page proves there is a next one; the service cuts it off.
      .limit(opts.limit + 1)
  )
}

/** The Step 7 read queries, grouped so a service can take them as one dependency. */
export const readPolicyAssignmentQueries = {
  listAssignmentsCoveringDate,
  listAssignmentHistory,
  listPolicyHoldersPage,
}
