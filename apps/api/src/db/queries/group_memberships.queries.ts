import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { groupMemberships, type GroupMembership, type NewGroupMembership } from '../schema/index.js'
import type { Executor } from '../types.js'
import { touch } from './helpers.js'

export const insertGroupMembership = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewGroupMembership, 'companyId'>,
): Promise<GroupMembership> => {
  const rows = await ex
    .insert(groupMemberships)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getGroupMembershipById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<GroupMembership | undefined> => {
  const rows = await ex
    .select()
    .from(groupMemberships)
    .where(and(eq(groupMemberships.companyId, companyId), eq(groupMemberships.id, id)))
    .limit(1)
  return rows[0]
}

export const listCurrentMembershipsForEmployee = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
): Promise<GroupMembership[]> =>
  ex
    .select()
    .from(groupMemberships)
    .where(
      and(
        eq(groupMemberships.companyId, companyId),
        eq(groupMemberships.employeeId, employeeId),
        isNull(groupMemberships.supersededAt),
      ),
    )
    .orderBy(asc(groupMemberships.validFrom), asc(groupMemberships.id))

export const supersedeGroupMemberships = async (
  ex: Executor,
  companyId: string,
  ids: string[],
  now: Date,
): Promise<number> => {
  if (ids.length === 0) return 0
  const rows = await ex
    .update(groupMemberships)
    .set(touch({ supersededAt: now }, now))
    .where(
      and(
        eq(groupMemberships.companyId, companyId),
        inArray(groupMemberships.id, ids),
        isNull(groupMemberships.supersededAt),
      ),
    )
    .returning({ id: groupMemberships.id })
  return rows.length
}

export const groupMembershipQueries = {
  insertGroupMembership,
  getGroupMembershipById,
  listCurrentMembershipsForEmployee,
  supersedeGroupMemberships,
}

/** Current memberships of several employees, one query for a whole batch. */
export const listCurrentMembershipsForEmployees = async (
  ex: Executor,
  companyId: string,
  employeeIds: string[],
): Promise<GroupMembership[]> => {
  if (employeeIds.length === 0) return []

  return ex
    .select()
    .from(groupMemberships)
    .where(
      and(
        eq(groupMemberships.companyId, companyId),
        inArray(groupMemberships.employeeId, employeeIds),
        isNull(groupMemberships.supersededAt),
      ),
    )
    .orderBy(
      asc(groupMemberships.employeeId),
      asc(groupMemberships.validFrom),
      asc(groupMemberships.id),
    )
}
