import { and, asc, eq, getTableColumns, inArray, isNull } from 'drizzle-orm'
import {
  ruleConditionGroups,
  ruleVersions,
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

/** The condition groups of every current rule version, ordered by rule version, kind and position. */
export const listGroupsForCurrentRuleVersions = async (
  ex: Executor,
  companyId: string,
): Promise<RuleConditionGroup[]> =>
  ex
    .select({ ...getTableColumns(ruleConditionGroups) })
    .from(ruleConditionGroups)
    .innerJoin(
      ruleVersions,
      and(
        eq(ruleVersions.id, ruleConditionGroups.ruleVersionId),
        eq(ruleVersions.companyId, companyId),
      ),
    )
    .where(and(eq(ruleConditionGroups.companyId, companyId), isNull(ruleVersions.supersededAt)))
    .orderBy(
      asc(ruleConditionGroups.ruleVersionId),
      asc(ruleConditionGroups.kind),
      asc(ruleConditionGroups.position),
      asc(ruleConditionGroups.id),
    )

/** The condition groups of several rule versions at once; [] for an empty id list. */
export const listGroupsForRuleVersions = async (
  ex: Executor,
  companyId: string,
  ruleVersionIds: string[],
): Promise<RuleConditionGroup[]> => {
  if (ruleVersionIds.length === 0) return []

  return ex
    .select()
    .from(ruleConditionGroups)
    .where(
      and(
        eq(ruleConditionGroups.companyId, companyId),
        inArray(ruleConditionGroups.ruleVersionId, ruleVersionIds),
      ),
    )
    .orderBy(
      asc(ruleConditionGroups.ruleVersionId),
      asc(ruleConditionGroups.kind),
      asc(ruleConditionGroups.position),
      asc(ruleConditionGroups.id),
    )
}

/** The Step 6 Recompute condition lookups, grouped so a service can take them as one dependency. */
export const recomputeRuleConditionGroupQueries = { listGroupsForRuleVersions }
