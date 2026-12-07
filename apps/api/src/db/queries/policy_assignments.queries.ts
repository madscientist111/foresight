/**
 * Only `src/recompute/` may import the writers in this file (AGENTS.md convention 9).
 */
import { and, asc, eq, gt, gte, inArray, isNull, or, sql } from 'drizzle-orm'
import {
  policyAssignments,
  type NewPolicyAssignment,
  type PolicyAssignment,
} from '../schema/index.js'
import type { Executor } from '../types.js'
import { touch } from './helpers.js'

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
