import { and, asc, eq, getTableColumns, gt, inArray, isNull, lte, or } from 'drizzle-orm'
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

/** The conditions of several rule versions at once; [] for an empty id list. */
export const listConditionsForRuleVersions = async (
  ex: Executor,
  companyId: string,
  ruleVersionIds: string[],
): Promise<RuleCondition[]> => {
  if (ruleVersionIds.length === 0) return []

  return ex
    .select()
    .from(ruleConditions)
    .where(
      and(
        eq(ruleConditions.companyId, companyId),
        inArray(ruleConditions.ruleVersionId, ruleVersionIds),
      ),
    )
    .orderBy(asc(ruleConditions.groupId), asc(ruleConditions.position), asc(ruleConditions.id))
}

/** The Step 6 Recompute condition lookups, grouped so a service can take them as one dependency. */
export const recomputeRuleConditionQueries = { listConditionsForRuleVersions }

/**
 * The raw `values` arrays of the tenure conditions on current rule versions live at some point in
 * `span` (`valid_from <= to` and no `valid_to`, or a `valid_to` after `from`). The nightly run turns
 * those values into the month thresholds whose anniversaries it has to check.
 */
export const listTenureConditionValuesLiveBetween = async (
  ex: Executor,
  companyId: string,
  span: { from: string; to: string },
): Promise<unknown[][]> => {
  const rows = await ex
    .select({ values: ruleConditions.values })
    .from(ruleConditions)
    .innerJoin(
      ruleVersions,
      and(eq(ruleVersions.id, ruleConditions.ruleVersionId), eq(ruleVersions.companyId, companyId)),
    )
    .where(
      and(
        eq(ruleConditions.companyId, companyId),
        eq(ruleConditions.field, 'tenure_months'),
        isNull(ruleVersions.supersededAt),
        lte(ruleVersions.validFrom, span.to),
        or(isNull(ruleVersions.validTo), gt(ruleVersions.validTo, span.from)),
      ),
    )
  return rows.map((row) => row.values)
}
