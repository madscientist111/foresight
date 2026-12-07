import { and, asc, count, desc, eq, exists, gt, ilike, isNull, lte, not, or } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import {
  policies,
  ruleVersionPolicies,
  ruleVersions,
  rules,
  type NewRule,
  type Rule,
} from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern, touch } from './helpers.js'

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

/** The rule row, locked until the transaction ends: two saves of one rule run one after the other. */
export const lockRuleById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Rule | undefined> => {
  const rows = await ex
    .select()
    .from(rules)
    .where(and(eq(rules.companyId, companyId), eq(rules.id, id)))
    .limit(1)
    .for('update')
  return rows[0]
}

/** Renames a rule in place; the name is not dated, the versions are. */
export const updateRuleName = async (
  ex: Executor,
  companyId: string,
  id: string,
  name: string,
  now: Date,
): Promise<Rule | undefined> => {
  const rows = await ex
    .update(rules)
    .set(touch({ name }, now))
    .where(and(eq(rules.companyId, companyId), eq(rules.id, id)))
    .returning()
  return rows[0]
}

/** One page request of the rule list; `today` decides the status filter. */
export type RuleListSpec = {
  query: string | undefined
  categoryId: string | undefined
  policyId: string | undefined
  status: 'live' | 'scheduled' | 'ended' | undefined
  today: string
  sortOrder: 'asc' | 'desc'
  cursor: { value: string | number | null; id: string } | undefined
  limit: number
}

// A current (not superseded) version of the rule in the outer query, narrowed by `condition`.
const currentVersionExists = (ex: Executor, companyId: string, condition?: SQL): SQL =>
  exists(
    ex
      .select({ id: ruleVersions.id })
      .from(ruleVersions)
      .where(
        and(
          eq(ruleVersions.companyId, companyId),
          eq(ruleVersions.ruleId, rules.id),
          isNull(ruleVersions.supersededAt),
          condition,
        ),
      ),
  )

const currentPolicyExists = (ex: Executor, companyId: string, condition: SQL): SQL =>
  exists(
    ex
      .select({ id: ruleVersions.id })
      .from(ruleVersions)
      .innerJoin(
        ruleVersionPolicies,
        and(
          eq(ruleVersionPolicies.ruleVersionId, ruleVersions.id),
          eq(ruleVersionPolicies.companyId, companyId),
        ),
      )
      .innerJoin(
        policies,
        and(eq(policies.id, ruleVersionPolicies.policyId), eq(policies.companyId, companyId)),
      )
      .where(
        and(
          eq(ruleVersions.companyId, companyId),
          eq(ruleVersions.ruleId, rules.id),
          isNull(ruleVersions.supersededAt),
          condition,
        ),
      ),
  )

// live: a current version covers today; scheduled: not live and one starts after today; ended: neither.
const statusCondition = (
  ex: Executor,
  companyId: string,
  status: RuleListSpec['status'],
  today: string,
): SQL | undefined => {
  if (status === undefined) return undefined

  const live = currentVersionExists(
    ex,
    companyId,
    and(
      lte(ruleVersions.validFrom, today),
      or(isNull(ruleVersions.validTo), gt(ruleVersions.validTo, today)),
    ),
  )
  const upcoming = currentVersionExists(ex, companyId, gt(ruleVersions.validFrom, today))

  switch (status) {
    case 'live':
      return live
    case 'scheduled':
      return and(not(live), upcoming)
    case 'ended':
      return and(not(live), not(upcoming))
  }
}

/** Rules after the cursor in (name, id) order; the caller asks for `limit + 1` to see if more exist. */
export const listRulesPage = async (
  ex: Executor,
  companyId: string,
  spec: RuleListSpec,
): Promise<Rule[]> =>
  ex
    .select()
    .from(rules)
    .where(
      and(
        eq(rules.companyId, companyId),
        spec.query === undefined ? undefined : ilike(rules.name, likePattern(spec.query)),
        spec.categoryId === undefined
          ? undefined
          : currentPolicyExists(ex, companyId, eq(policies.categoryId, spec.categoryId)),
        spec.policyId === undefined
          ? undefined
          : currentPolicyExists(ex, companyId, eq(ruleVersionPolicies.policyId, spec.policyId)),
        statusCondition(ex, companyId, spec.status, spec.today),
        keysetAfter(rules.name, rules.id, spec.sortOrder, spec.cursor),
      ),
    )
    .orderBy(
      spec.sortOrder === 'asc' ? asc(rules.name) : desc(rules.name),
      spec.sortOrder === 'asc' ? asc(rules.id) : desc(rules.id),
    )
    .limit(spec.limit)
