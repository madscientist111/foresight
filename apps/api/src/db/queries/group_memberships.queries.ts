import { and, asc, between, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm'
import {
  employees,
  groupMemberships,
  type GroupMembership,
  type NewGroupMembership,
} from '../schema/index.js'
import type { IsoDate } from '../../lib/dates.js'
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

/** The row with this id while it is still the current one; a superseded row is not found. */
export const getCurrentGroupMembershipById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<GroupMembership | undefined> => {
  const rows = await ex
    .select()
    .from(groupMemberships)
    .where(
      and(
        eq(groupMemberships.companyId, companyId),
        eq(groupMemberships.id, id),
        isNull(groupMemberships.supersededAt),
      ),
    )
    .limit(1)
  return rows[0]
}

/** One member of a group on a date, with the employee summary the list shows. */
export type GroupMemberOn = {
  membership: GroupMembership
  employee: { id: string; fullName: string; email: string }
}

/** Current memberships of one group covering `asOf`, by employee name then membership id. */
export const listMembersOfGroupOn = async (
  ex: Executor,
  companyId: string,
  groupId: string,
  asOf: IsoDate,
): Promise<GroupMemberOn[]> =>
  ex
    .select({
      membership: groupMemberships,
      employee: { id: employees.id, fullName: employees.fullName, email: employees.email },
    })
    .from(groupMemberships)
    .innerJoin(
      employees,
      and(eq(employees.companyId, companyId), eq(employees.id, groupMemberships.employeeId)),
    )
    .where(
      and(
        eq(groupMemberships.companyId, companyId),
        eq(groupMemberships.groupId, groupId),
        isNull(groupMemberships.supersededAt),
        lte(groupMemberships.validFrom, asOf),
        or(isNull(groupMemberships.validTo), gt(groupMemberships.validTo, asOf)),
      ),
    )
    .orderBy(asc(employees.fullName), asc(groupMemberships.id))

export const groupMembershipQueries = {
  insertGroupMembership,
  getGroupMembershipById,
  getCurrentGroupMembershipById,
  listCurrentMembershipsForEmployee,
  listMembersOfGroupOn,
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

/** Employees whose current membership starts or ends inside `span` (both ends inclusive). */
export const listEmployeeIdsWithMembershipBoundaryBetween = async (
  ex: Executor,
  companyId: string,
  span: { from: string; to: string },
): Promise<string[]> => {
  const rows = await ex
    .selectDistinct({ employeeId: groupMemberships.employeeId })
    .from(groupMemberships)
    .where(
      and(
        eq(groupMemberships.companyId, companyId),
        isNull(groupMemberships.supersededAt),
        or(
          between(groupMemberships.validFrom, span.from, span.to),
          between(groupMemberships.validTo, span.from, span.to),
        ),
      ),
    )
    .orderBy(asc(groupMemberships.employeeId))
  return rows.map((row) => row.employeeId)
}
