import { and, asc, eq } from 'drizzle-orm'
import {
  ruleConditionGroups,
  type NewRuleConditionGroup,
  type RuleConditionGroup,
} from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertRuleConditionGroup = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewRuleConditionGroup, 'companyId'>,
): Promise<RuleConditionGroup> => {
  const rows = await ex
    .insert(ruleConditionGroups)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getRuleConditionGroupById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<RuleConditionGroup | undefined> => {
  const rows = await ex
    .select()
    .from(ruleConditionGroups)
    .where(and(eq(ruleConditionGroups.companyId, companyId), eq(ruleConditionGroups.id, id)))
    .limit(1)
  return rows[0]
}

export const listGroupsForRuleVersion = async (
  ex: Executor,
  companyId: string,
  ruleVersionId: string,
): Promise<RuleConditionGroup[]> =>
  ex
    .select()
    .from(ruleConditionGroups)
    .where(
      and(
        eq(ruleConditionGroups.companyId, companyId),
        eq(ruleConditionGroups.ruleVersionId, ruleVersionId),
      ),
    )
    .orderBy(asc(ruleConditionGroups.position), asc(ruleConditionGroups.id))

export const ruleConditionGroupQueries = {
  insertRuleConditionGroup,
  getRuleConditionGroupById,
  listGroupsForRuleVersion,
}
