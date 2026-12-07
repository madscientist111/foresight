import { and, asc, count, eq } from 'drizzle-orm'
import { rules, type NewRule, type Rule } from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertRule = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewRule, 'companyId'>,
): Promise<Rule> => {
  const rows = await ex
    .insert(rules)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getRuleById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Rule | undefined> => {
  const rows = await ex
    .select()
    .from(rules)
    .where(and(eq(rules.companyId, companyId), eq(rules.id, id)))
    .limit(1)
  return rows[0]
}

export const listRules = async (ex: Executor, companyId: string): Promise<Rule[]> =>
  ex.select().from(rules).where(eq(rules.companyId, companyId)).orderBy(asc(rules.id))

export const countRules = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex.select({ value: count() }).from(rules).where(eq(rules.companyId, companyId))
  return rows[0]?.value ?? 0
}

export const ruleQueries = { insertRule, getRuleById, listRules, countRules }
