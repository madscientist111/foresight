import { and, asc, between, count, eq, inArray, isNull, or } from 'drizzle-orm'
import { overrides, type NewOverride, type Override } from '../schema/index.js'
import type { Executor } from '../types.js'
import { touch } from './helpers.js'

export const insertOverride = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewOverride, 'companyId'>,
): Promise<Override> => {
  const rows = await ex
    .insert(overrides)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getOverrideById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Override | undefined> => {
  const rows = await ex
    .select()
    .from(overrides)
    .where(and(eq(overrides.companyId, companyId), eq(overrides.id, id)))
    .limit(1)
  return rows[0]
}

export const listCurrentOverridesForEmployee = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
): Promise<Override[]> =>
  ex
    .select()
    .from(overrides)
    .where(
      and(
        eq(overrides.companyId, companyId),
        eq(overrides.employeeId, employeeId),
        isNull(overrides.supersededAt),
      ),
    )
    .orderBy(asc(overrides.validFrom), asc(overrides.id))

export const supersedeOverrides = async (
  ex: Executor,
  companyId: string,
  ids: string[],
  now: Date,
): Promise<number> => {
  if (ids.length === 0) return 0
  const rows = await ex
    .update(overrides)
    .set(touch({ supersededAt: now }, now))
    .where(
      and(
        eq(overrides.companyId, companyId),
        inArray(overrides.id, ids),
        isNull(overrides.supersededAt),
      ),
    )
    .returning({ id: overrides.id })
  return rows.length
}

export const countOverrides = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(overrides)
    .where(eq(overrides.companyId, companyId))
  return rows[0]?.value ?? 0
}

export const overrideQueries = {
  insertOverride,
  getOverrideById,
  listCurrentOverridesForEmployee,
  supersedeOverrides,
  countOverrides,
}

/** Current overrides of several employees, one query for a whole batch. */
export const listCurrentOverridesForEmployees = async (
  ex: Executor,
  companyId: string,
  employeeIds: string[],
): Promise<Override[]> => {
  if (employeeIds.length === 0) return []

  return ex
    .select()
    .from(overrides)
    .where(
      and(
        eq(overrides.companyId, companyId),
        inArray(overrides.employeeId, employeeIds),
        isNull(overrides.supersededAt),
      ),
    )
    .orderBy(asc(overrides.employeeId), asc(overrides.validFrom), asc(overrides.id))
}

/** One override that is still in force: a superseded row is history and cannot be changed. */
export const getCurrentOverrideById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Override | undefined> => {
  const rows = await ex
    .select()
    .from(overrides)
    .where(
      and(eq(overrides.companyId, companyId), eq(overrides.id, id), isNull(overrides.supersededAt)),
    )
    .limit(1)
  return rows[0]
}

/** Employees whose current override starts or ends inside `span` (both ends inclusive). */
export const listEmployeeIdsWithOverrideBoundaryBetween = async (
  ex: Executor,
  companyId: string,
  span: { from: string; to: string },
): Promise<string[]> => {
  const rows = await ex
    .selectDistinct({ employeeId: overrides.employeeId })
    .from(overrides)
    .where(
      and(
        eq(overrides.companyId, companyId),
        isNull(overrides.supersededAt),
        or(
          between(overrides.validFrom, span.from, span.to),
          between(overrides.validTo, span.from, span.to),
        ),
      ),
    )
    .orderBy(asc(overrides.employeeId))
  return rows.map((row) => row.employeeId)
}
