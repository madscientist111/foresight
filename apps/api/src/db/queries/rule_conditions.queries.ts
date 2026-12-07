import { and, asc, eq, getTableColumns, isNull } from 'drizzle-orm'
import {
  ruleConditions,
  ruleVersions,
  type NewRuleCondition,
  type RuleCondition,
} from '../schema/index.js'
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

/** The conditions of every current rule version, ordered by group and position. */
export const listConditionsForCurrentRuleVersions = async (
  ex: Executor,
  companyId: string,
): Promise<RuleCondition[]> =>
  ex
    .select({ ...getTableColumns(ruleConditions) })
    .from(ruleConditions)
    .innerJoin(
      ruleVersions,
      and(eq(ruleVersions.id, ruleConditions.ruleVersionId), eq(ruleVersions.companyId, companyId)),
    )
    .where(and(eq(ruleConditions.companyId, companyId), isNull(ruleVersions.supersededAt)))
    .orderBy(asc(ruleConditions.groupId), asc(ruleConditions.position), asc(ruleConditions.id))
