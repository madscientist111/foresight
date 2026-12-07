import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import {
  policies,
  ruleVersionPolicies,
  ruleVersions,
  type NewRuleVersionPolicy,
  type RuleVersionPolicy,
} from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertRuleVersionPolicy = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewRuleVersionPolicy, 'companyId'>,
): Promise<RuleVersionPolicy> => {
  const rows = await ex
    .insert(ruleVersionPolicies)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const listPoliciesForRuleVersion = async (
  ex: Executor,
  companyId: string,
  ruleVersionId: string,
): Promise<RuleVersionPolicy[]> =>
  ex
    .select()
    .from(ruleVersionPolicies)
    .where(
      and(
        eq(ruleVersionPolicies.companyId, companyId),
        eq(ruleVersionPolicies.ruleVersionId, ruleVersionId),
      ),
    )
    .orderBy(asc(ruleVersionPolicies.policyId))

export const ruleVersionPolicyQueries = {
  insertRuleVersionPolicy,
  listPoliciesForRuleVersion,
}

export type RuleVersionPolicyRef = {
  ruleVersionId: string
  policyId: string
  categoryId: string
}

/** The policy of each current rule version, with the category the policy belongs to. */
export const listPoliciesForCurrentRuleVersions = async (
  ex: Executor,
  companyId: string,
): Promise<RuleVersionPolicyRef[]> =>
  ex
    .select({
      ruleVersionId: ruleVersionPolicies.ruleVersionId,
      policyId: ruleVersionPolicies.policyId,
      categoryId: policies.categoryId,
    })
    .from(ruleVersionPolicies)
    .innerJoin(
      ruleVersions,
      and(
        eq(ruleVersions.id, ruleVersionPolicies.ruleVersionId),
        eq(ruleVersions.companyId, companyId),
      ),
    )
    .innerJoin(
      policies,
      and(eq(policies.id, ruleVersionPolicies.policyId), eq(policies.companyId, companyId)),
    )
    .where(and(eq(ruleVersionPolicies.companyId, companyId), isNull(ruleVersions.supersededAt)))
    .orderBy(asc(ruleVersionPolicies.ruleVersionId), asc(ruleVersionPolicies.policyId))

/** Every policy the rule ever names, over its current and superseded versions. */
export const listPolicyIdsOfRule = async (
  ex: Executor,
  companyId: string,
  ruleId: string,
): Promise<string[]> => {
  const rows = await ex
    .selectDistinct({ policyId: ruleVersionPolicies.policyId })
    .from(ruleVersionPolicies)
    .innerJoin(
      ruleVersions,
      and(
        eq(ruleVersions.id, ruleVersionPolicies.ruleVersionId),
        eq(ruleVersions.companyId, companyId),
      ),
    )
    .where(and(eq(ruleVersionPolicies.companyId, companyId), eq(ruleVersions.ruleId, ruleId)))
    .orderBy(asc(ruleVersionPolicies.policyId))
  return rows.map((row) => row.policyId)
}

/** The Step 6 Recompute rule-version policy lookups, grouped so a service can take them as one. */
export const recomputeRuleVersionPolicyQueries = { listPolicyIdsOfRule }

/** The policies of several rule versions at once; [] for an empty id list. */
export const listPoliciesForRuleVersions = async (
  ex: Executor,
  companyId: string,
  ruleVersionIds: string[],
): Promise<RuleVersionPolicy[]> => {
  if (ruleVersionIds.length === 0) return []

  return ex
    .select()
    .from(ruleVersionPolicies)
    .where(
      and(
        eq(ruleVersionPolicies.companyId, companyId),
        inArray(ruleVersionPolicies.ruleVersionId, ruleVersionIds),
      ),
    )
    .orderBy(asc(ruleVersionPolicies.ruleVersionId), asc(ruleVersionPolicies.policyId))
}
