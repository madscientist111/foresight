import { and, asc, count, eq, isNull } from 'drizzle-orm'
import { policies, type NewPolicy, type Policy } from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertPolicy = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewPolicy, 'companyId'>,
): Promise<Policy> => {
  const rows = await ex
    .insert(policies)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getPolicyById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Policy | undefined> => {
  const rows = await ex
    .select()
    .from(policies)
    .where(and(eq(policies.companyId, companyId), eq(policies.id, id)))
    .limit(1)
  return rows[0]
}

export const listLivePoliciesForCategory = async (
  ex: Executor,
  companyId: string,
  categoryId: string,
): Promise<Policy[]> =>
  ex
    .select()
    .from(policies)
    .where(
      and(
        eq(policies.companyId, companyId),
        eq(policies.categoryId, categoryId),
        isNull(policies.archivedAt),
      ),
    )
    .orderBy(asc(policies.name), asc(policies.id))

export const countPolicies = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(policies)
    .where(eq(policies.companyId, companyId))
  return rows[0]?.value ?? 0
}

export const policyQueries = {
  insertPolicy,
  getPolicyById,
  listLivePoliciesForCategory,
  countPolicies,
}
