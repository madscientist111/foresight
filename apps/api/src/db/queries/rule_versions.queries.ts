import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { ruleVersions, type NewRuleVersion, type RuleVersion } from '../schema/index.js'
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
