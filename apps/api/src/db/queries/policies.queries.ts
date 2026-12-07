import { and, asc, count, desc, eq, gt, ilike, isNull, or } from 'drizzle-orm'
import {
  categoryDefaults,
  overrides,
  policies,
  ruleVersionPolicies,
  ruleVersions,
  type NewPolicy,
  type Policy,
} from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern, touch } from './helpers.js'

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

/** One page request: the keyword, the archived and category filters, the keyset position, the size. */
export type PolicyListSpec = {
  query: string | undefined
  includeArchived: boolean
  categoryId: string | undefined
  sortOrder: 'asc' | 'desc'
  cursor: { value: string | number | null; id: string } | undefined
  limit: number
}

/** Rows after the cursor in (name, id) order; the caller asks for `limit + 1` to see if more exist. */
export const listPoliciesPage = async (
  ex: Executor,
  companyId: string,
  spec: PolicyListSpec,
): Promise<Policy[]> =>
  ex
    .select()
    .from(policies)
    .where(
      and(
        eq(policies.companyId, companyId),
        spec.includeArchived ? undefined : isNull(policies.archivedAt),
        spec.categoryId === undefined ? undefined : eq(policies.categoryId, spec.categoryId),
        spec.query === undefined ? undefined : ilike(policies.name, likePattern(spec.query)),
        keysetAfter(policies.name, policies.id, spec.sortOrder, spec.cursor),
      ),
    )
    .orderBy(
      spec.sortOrder === 'asc' ? asc(policies.name) : desc(policies.name),
      spec.sortOrder === 'asc' ? asc(policies.id) : desc(policies.id),
    )
    .limit(spec.limit)

/**
 * Sets `archived_at` on a live row. An already archived row (or another company's) matches nothing,
 * so a repeated archive writes no second event and no second timestamp.
 */
export const archivePolicy = async (
  ex: Executor,
  companyId: string,
  id: string,
  now: Date,
): Promise<Policy | undefined> => {
  const rows = await ex
    .update(policies)
    .set(touch({ archivedAt: now }, now))
    .where(and(eq(policies.companyId, companyId), eq(policies.id, id), isNull(policies.archivedAt)))
    .returning()
  return rows[0]
}

/**
 * Whether anything still live uses the policy: a current rule version that has not ended and lists
 * it, a current pin on it, or a current category default for it. Any of them blocks archiving.
 */
export const isPolicyInUse = async (
  ex: Executor,
  companyId: string,
  policyId: string,
  today: string,
): Promise<boolean> => {
  const ruleRows = await ex
    .select({ id: ruleVersionPolicies.ruleVersionId })
    .from(ruleVersionPolicies)
    .innerJoin(ruleVersions, eq(ruleVersions.id, ruleVersionPolicies.ruleVersionId))
    .where(
      and(
        eq(ruleVersionPolicies.companyId, companyId),
        eq(ruleVersionPolicies.policyId, policyId),
        eq(ruleVersions.companyId, companyId),
        isNull(ruleVersions.supersededAt),
        or(isNull(ruleVersions.validTo), gt(ruleVersions.validTo, today)),
      ),
    )
    .limit(1)
  if (ruleRows.length > 0) return true

  const pinRows = await ex
    .select({ id: overrides.id })
    .from(overrides)
    .where(
      and(
        eq(overrides.companyId, companyId),
        eq(overrides.policyId, policyId),
        eq(overrides.kind, 'pin'),
        isNull(overrides.supersededAt),
        or(isNull(overrides.validTo), gt(overrides.validTo, today)),
      ),
    )
    .limit(1)
  if (pinRows.length > 0) return true

  const defaultRows = await ex
    .select({ id: categoryDefaults.id })
    .from(categoryDefaults)
    .where(
      and(
        eq(categoryDefaults.companyId, companyId),
        eq(categoryDefaults.policyId, policyId),
        isNull(categoryDefaults.supersededAt),
        or(isNull(categoryDefaults.validTo), gt(categoryDefaults.validTo, today)),
      ),
    )
    .limit(1)

  return defaultRows.length > 0
}

export const policyQueries = {
  insertPolicy,
  getPolicyById,
  listLivePoliciesForCategory,
  countPolicies,
  listPoliciesPage,
  archivePolicy,
  isPolicyInUse,
}

// ---------------------------------------------------------------------------------------------
// Read and audit queries (Step 7). They only read.
// ---------------------------------------------------------------------------------------------

/** Every policy of the company, archived ones too: the read API names policies by id. */
export const listPoliciesForCompany = async (ex: Executor, companyId: string): Promise<Policy[]> =>
  ex.select().from(policies).where(eq(policies.companyId, companyId)).orderBy(asc(policies.id))

/** The Step 7 read queries, grouped so a service can take them as one dependency. */
export const readPolicyQueries = { listPoliciesForCompany }
