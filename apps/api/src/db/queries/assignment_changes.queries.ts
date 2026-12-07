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
