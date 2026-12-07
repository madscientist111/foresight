/**
 * Only `src/recompute/` may import the writers in this file (AGENTS.md convention 9).
 */
import { and, asc, eq } from 'drizzle-orm'
import {
  policyAssignments,
  type NewPolicyAssignment,
  type PolicyAssignment,
} from '../schema/index.js'
import type { Executor } from '../types.js'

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
