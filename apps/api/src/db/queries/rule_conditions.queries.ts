import { and, asc, eq } from 'drizzle-orm'
import { ruleConditions, type NewRuleCondition, type RuleCondition } from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertRuleCondition = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewRuleCondition, 'companyId'>,
): Promise<RuleCondition> => {
  const rows = await ex
    .insert(ruleConditions)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getRuleConditionById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<RuleCondition | undefined> => {
  const rows = await ex
    .select()
    .from(ruleConditions)
    .where(and(eq(ruleConditions.companyId, companyId), eq(ruleConditions.id, id)))
    .limit(1)
  return rows[0]
}

export const listConditionsForRuleVersion = async (
  ex: Executor,
  companyId: string,
  ruleVersionId: string,
): Promise<RuleCondition[]> =>
  ex
    .select()
    .from(ruleConditions)
    .where(
      and(eq(ruleConditions.companyId, companyId), eq(ruleConditions.ruleVersionId, ruleVersionId)),
    )
    .orderBy(asc(ruleConditions.groupId), asc(ruleConditions.position), asc(ruleConditions.id))

export const ruleConditionQueries = {
  insertRuleCondition,
  getRuleConditionById,
  listConditionsForRuleVersion,
}
