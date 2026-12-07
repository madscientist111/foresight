import { and, asc, between, eq, gt, inArray, isNull, getTableColumns, max, or } from 'drizzle-orm'
import { ruleVersions, rules, type NewRuleVersion, type RuleVersion } from '../schema/index.js'
import type { Executor } from '../types.js'
import { touch } from './helpers.js'

export const insertRuleVersion = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewRuleVersion, 'companyId'>,
): Promise<RuleVersion> => {
  const rows = await ex
    .insert(ruleVersions)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getRuleVersionById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<RuleVersion | undefined> => {
  const rows = await ex
    .select()
    .from(ruleVersions)
    .where(and(eq(ruleVersions.companyId, companyId), eq(ruleVersions.id, id)))
    .limit(1)
  return rows[0]
}

export const listCurrentVersionsForRule = async (
  ex: Executor,
  companyId: string,
  ruleId: string,
): Promise<RuleVersion[]> =>
  ex
    .select()
    .from(ruleVersions)
    .where(
      and(
        eq(ruleVersions.companyId, companyId),
        eq(ruleVersions.ruleId, ruleId),
        isNull(ruleVersions.supersededAt),
      ),
    )
    .orderBy(asc(ruleVersions.validFrom), asc(ruleVersions.id))

export const supersedeRuleVersions = async (
  ex: Executor,
  companyId: string,
  ids: string[],
  now: Date,
): Promise<number> => {
  if (ids.length === 0) return 0
  const rows = await ex
    .update(ruleVersions)
    .set(touch({ supersededAt: now }, now))
    .where(
      and(
        eq(ruleVersions.companyId, companyId),
        inArray(ruleVersions.id, ids),
        isNull(ruleVersions.supersededAt),
      ),
    )
    .returning({ id: ruleVersions.id })
  return rows.length
}

export const ruleVersionQueries = {
  insertRuleVersion,
  getRuleVersionById,
  listCurrentVersionsForRule,
  supersedeRuleVersions,
}

export type RuleVersionWithName = RuleVersion & { ruleName: string }

/** Every current rule version of the company with the name of its rule, in one query. */
export const listCurrentRuleVersionsWithNames = async (
  ex: Executor,
  companyId: string,
): Promise<RuleVersionWithName[]> =>
  ex
    .select({ ...getTableColumns(ruleVersions), ruleName: rules.name })
    .from(ruleVersions)
    .innerJoin(rules, and(eq(rules.id, ruleVersions.ruleId), eq(rules.companyId, companyId)))
    .where(and(eq(ruleVersions.companyId, companyId), isNull(ruleVersions.supersededAt)))
    .orderBy(asc(ruleVersions.ruleId), asc(ruleVersions.validFrom), asc(ruleVersions.id))

/**
 * Every version of the rule that reaches `from`, current and superseded: Recompute needs the old
 * version too, because employees may still hold assignments the old one produced.
 */
export const listVersionsOfRuleFrom = async (
  ex: Executor,
  companyId: string,
  ruleId: string,
  from: string,
): Promise<RuleVersion[]> =>
  ex
    .select()
    .from(ruleVersions)
    .where(
      and(
        eq(ruleVersions.companyId, companyId),
        eq(ruleVersions.ruleId, ruleId),
        or(isNull(ruleVersions.validTo), gt(ruleVersions.validTo, from)),
      ),
    )
    .orderBy(asc(ruleVersions.validFrom), asc(ruleVersions.id))

/** The Step 6 Recompute rule-version lookups, grouped so a service can take them as one. */
export const recomputeRuleVersionQueries = { listVersionsOfRuleFrom }

// ---------------------------------------------------------------------------------------------
// Read and audit queries (Step 7). They only read.
// ---------------------------------------------------------------------------------------------

/**
 * The asked rule versions with the name of their rule, superseded ones included: an explanation
 * names the versions a decision was made with, which may already be superseded. [] for no ids.
 */
export const listRuleVersionsWithNamesByIds = async (
  ex: Executor,
  companyId: string,
  ids: readonly string[],
): Promise<RuleVersionWithName[]> => {
  if (ids.length === 0) return []

  return ex
    .select({ ...getTableColumns(ruleVersions), ruleName: rules.name })
    .from(ruleVersions)
    .innerJoin(rules, and(eq(rules.id, ruleVersions.ruleId), eq(rules.companyId, companyId)))
    .where(and(eq(ruleVersions.companyId, companyId), inArray(ruleVersions.id, ids)))
    .orderBy(asc(ruleVersions.ruleId), asc(ruleVersions.version), asc(ruleVersions.id))
}

/** The Step 7 read queries, grouped so a service can take them as one dependency. */
export const readRuleVersionQueries = { listRuleVersionsWithNamesByIds }

/**
 * Current rule versions that start or end inside `span` (both ends inclusive). A version boundary
 * means the policies that version resolves to may have changed, so the rule needs a new job.
 */
export const listRuleVersionBoundariesBetween = async (
  ex: Executor,
  companyId: string,
  span: { from: string; to: string },
): Promise<{ ruleId: string; validFrom: string; validTo: string | null }[]> =>
  ex
    .select({
      ruleId: ruleVersions.ruleId,
      validFrom: ruleVersions.validFrom,
      validTo: ruleVersions.validTo,
    })
    .from(ruleVersions)
    .where(
      and(
        eq(ruleVersions.companyId, companyId),
        isNull(ruleVersions.supersededAt),
        or(
          between(ruleVersions.validFrom, span.from, span.to),
          between(ruleVersions.validTo, span.from, span.to),
        ),
      ),
    )
    .orderBy(asc(ruleVersions.ruleId), asc(ruleVersions.validFrom), asc(ruleVersions.id))

/** The highest version number the rule ever had, superseded rows included; 0 for none. */
export const getLatestRuleVersionNumber = async (
  ex: Executor,
  companyId: string,
  ruleId: string,
): Promise<number> => {
  const rows = await ex
    .select({ value: max(ruleVersions.version) })
    .from(ruleVersions)
    .where(and(eq(ruleVersions.companyId, companyId), eq(ruleVersions.ruleId, ruleId)))
  return rows[0]?.value ?? 0
}

/** The highest version number of each rule, superseded rows included; [] for an empty id list. */
export const listLatestVersionNumbers = async (
  ex: Executor,
  companyId: string,
  ruleIds: string[],
): Promise<{ ruleId: string; latest: number }[]> => {
  if (ruleIds.length === 0) return []

  const rows = await ex
    .select({ ruleId: ruleVersions.ruleId, latest: max(ruleVersions.version) })
    .from(ruleVersions)
    .where(and(eq(ruleVersions.companyId, companyId), inArray(ruleVersions.ruleId, ruleIds)))
    .groupBy(ruleVersions.ruleId)
  return rows.map((row) => ({ ruleId: row.ruleId, latest: row.latest ?? 0 }))
}

/** Every version row of the rule, current and superseded, by version number. */
export const listVersionsForRule = async (
  ex: Executor,
  companyId: string,
  ruleId: string,
): Promise<RuleVersion[]> =>
  ex
    .select()
    .from(ruleVersions)
    .where(and(eq(ruleVersions.companyId, companyId), eq(ruleVersions.ruleId, ruleId)))
    .orderBy(asc(ruleVersions.version), asc(ruleVersions.id))

/** The current versions of several rules at once; [] for an empty id list. */
export const listCurrentVersionsForRules = async (
  ex: Executor,
  companyId: string,
  ruleIds: string[],
): Promise<RuleVersion[]> => {
  if (ruleIds.length === 0) return []

  return ex
    .select()
    .from(ruleVersions)
    .where(
      and(
        eq(ruleVersions.companyId, companyId),
        inArray(ruleVersions.ruleId, ruleIds),
        isNull(ruleVersions.supersededAt),
      ),
    )
    .orderBy(asc(ruleVersions.ruleId), asc(ruleVersions.validFrom), asc(ruleVersions.id))
}
