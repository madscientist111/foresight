/**
 * Only `src/recompute/` may import the writers in this file (AGENTS.md convention 9).
 */
import { and, asc, eq } from 'drizzle-orm'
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
