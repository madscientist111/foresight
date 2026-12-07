import { sql, type SQL } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import {
  listEmployeeIdsMatchingVersionFilter,
  listEmployeeIdsWithVersionBetween,
} from '../db/queries/employee_versions.queries.js'
import { listEmployeeIdsHoldingPolicies } from '../db/queries/policy_assignments.queries.js'
import { listGroupsForRuleVersions } from '../db/queries/rule_condition_groups.queries.js'
import { listConditionsForRuleVersions } from '../db/queries/rule_conditions.queries.js'
import { listPolicyIdsOfRule } from '../db/queries/rule_version_policies.queries.js'
import { listVersionsOfRuleFrom } from '../db/queries/rule_versions.queries.js'
import {
  employeeVersions,
  type RuleCondition,
  type RuleConditionGroup,
} from '../db/schema/index.js'
import type { Executor } from '../db/types.js'
import type { IsoDate } from '../lib/dates.js'
import type {
  Condition,
  ConditionGroup,
  ConditionValue,
  Operator,
  RuleField,
} from '../resolver/types.js'

// The condition fields a rule can be answered from the employee version row directly. Everything
// else (tenure, group membership, whether anyone reports to the person) is derived for a date, so
// no column can decide it and the prefilter has to stay open (TRUE) for it.
const VERSION_COLUMNS = {
  employment_type: employeeVersions.employmentType,
  pay_type: employeeVersions.payType,
  country: employeeVersions.country,
  state: employeeVersions.state,
  department_id: employeeVersions.departmentId,
  work_location_id: employeeVersions.workLocationId,
  position_type: employeeVersions.positionType,
  position_level: employeeVersions.positionLevel,
  work_mode: employeeVersions.workMode,
  manager_id: employeeVersions.managerId,
  hire_date: employeeVersions.hireDate,
} satisfies Partial<Record<RuleField, PgColumn>>

// Code-unit order (never localeCompare) keeps every sort here reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const compareNumbers = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1)

const sortedDistinct = (values: readonly string[]): string[] =>
  [...new Set(values)].toSorted(compareStrings)

const isScalar = (value: unknown): value is ConditionValue =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

// A raw value list is unknown[]; anything but JSON scalars cannot be compared in SQL. Such a row
// would also make derive refuse to resolve, so it fails the job instead of narrowing the filter.
const valuesOf = (row: RuleCondition): ConditionValue[] => {
  const values = row.values.filter(isScalar)
  if (values.length !== row.values.length) {
    throw new Error(
      `rule version ${row.ruleVersionId}: condition ${row.id} holds a value that is not a JSON scalar`,
    )
  }

  return values
}

// The stored field and operator are text. A field or operator the catalogue no longer knows is
// passed through so `versionPrefilter` can answer TRUE for it, the safe direction for a superset.
const conditionOf = (row: RuleCondition): Condition => ({
  field: row.field as RuleField,
  operator: row.operator as Operator,
  values: valuesOf(row),
})

const GROUP_KIND_ORDER: Record<ConditionGroup['kind'], number> = { include: 0, exclude: 1 }

// Include groups come first, then exclude groups, each by position: the order derive reads them in.
const byGroupOrder = (a: RuleConditionGroup, b: RuleConditionGroup): number =>
  compareNumbers(GROUP_KIND_ORDER[a.kind], GROUP_KIND_ORDER[b.kind]) ||
  compareNumbers(a.position, b.position) ||
  compareStrings(a.id, b.id)

const byConditionOrder = (a: RuleCondition, b: RuleCondition): number =>
  compareNumbers(a.position, b.position) || compareStrings(a.id, b.id)

const groupOf = (
  row: RuleConditionGroup,
  conditions: readonly RuleCondition[],
): ConditionGroup => ({
  kind: row.kind,
  conditions: conditions.toSorted(byConditionOrder).map(conditionOf),
})

const groupBy = <Row, Key>(rows: readonly Row[], keyOf: (row: Row) => Key): Map<Key, Row[]> => {
  const groups = new Map<Key, Row[]>()

  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [row])
    else group.push(row)
  }

  return groups
}

const groupsByRuleVersion = (
  groupRows: readonly RuleConditionGroup[],
  conditionRows: readonly RuleCondition[],
): Map<string, ConditionGroup[]> => {
  const conditionsByGroup = groupBy(conditionRows, (row) => row.groupId)
  const rowsByVersion = groupBy(groupRows, (row) => row.ruleVersionId)
  const assembled = new Map<string, ConditionGroup[]>()

  for (const [ruleVersionId, rows] of rowsByVersion) {
    assembled.set(
      ruleVersionId,
      rows.toSorted(byGroupOrder).map((row) => groupOf(row, conditionsByGroup.get(row.id) ?? [])),
    )
  }

  return assembled
}

const columnFor = (field: string): PgColumn | undefined =>
  Object.hasOwn(VERSION_COLUMNS, field)
    ? VERSION_COLUMNS[field as keyof typeof VERSION_COLUMNS]
    : undefined

// Each value is bound as its own parameter: passing a JS array as one parameter would send
// Postgres a single text that matches nothing.
const textList = (values: readonly ConditionValue[]): SQL =>
  sql`(${sql.join(
    values.map((value) => sql`${String(value)}`),
    sql`, `,
  )})`

const equalityFilter = (column: PgColumn, values: readonly ConditionValue[]): SQL =>
  values.length === 0 ? sql`false` : sql`${column}::text in ${textList(values)}`

// The resolver treats a missing value as passing every negative operator, so NULL must match here.
const negativeEqualityFilter = (column: PgColumn, values: readonly ConditionValue[]): SQL =>
  values.length === 0
    ? sql`true`
    : sql`(${column} is null or ${column}::text not in ${textList(values)})`

const orderingFilter = (
  column: PgColumn,
  operator: 'gte' | 'lt',
  values: readonly ConditionValue[],
): SQL => {
  const [value] = values
  if (typeof value !== 'number') return sql`true`

  return operator === 'gte' ? sql`${column} >= ${value}` : sql`${column} < ${value}`
}

const dateFilter = (
  column: PgColumn,
  operator: 'before' | 'on_or_after',
  values: readonly ConditionValue[],
): SQL => {
  const [value] = values
  if (typeof value !== 'string') return sql`true`

  return operator === 'before' ? sql`${column} < ${value}::date` : sql`${column} >= ${value}::date`
}

const anyOf = (filters: readonly SQL[]): SQL => {
  const [only] = filters
  if (only === undefined) return sql`false`
  if (filters.length === 1) return only

  return sql`(${sql.join([...filters], sql` or `)})`
}

// TRUE is the answer whenever a column cannot decide the condition: recomputing one person too many
// writes nothing, while skipping one person the rule affects is a bug.
const conditionFilter = (condition: Condition): SQL => {
  const column = columnFor(condition.field)
  if (column === undefined) return sql`true`

  const { field, operator, values } = condition

  switch (operator) {
    case 'is':
    case 'any_of':
      return equalityFilter(column, values)
    case 'is_not':
    case 'none_of':
      return negativeEqualityFilter(column, values)
    case 'gte':
    case 'lt':
      return field === 'position_level' ? orderingFilter(column, operator, values) : sql`true`
    case 'before':
    case 'on_or_after':
      return field === 'hire_date' ? dateFilter(column, operator, values) : sql`true`
    default:
      // An operator the catalogue does not know cannot be pushed into SQL.
      return sql`true`
  }
}

/**
 * One rule version's include groups as a predicate over `employee_versions`: groups are OR-ed and
 * the conditions inside a group AND-ed, exactly like the resolver matches a rule.
 *
 * Exclude groups are ignored on purpose: excluding can only take matches away, so leaving them out
 * widens the set and never drops someone the rule could affect. A rule without an include group
 * matches nobody (FALSE); one with an empty include group matches everyone (TRUE).
 */
export const versionPrefilter = (groups: readonly ConditionGroup[]): SQL => {
  const includes = groups.filter((group) => group.kind === 'include')
  if (includes.length === 0) return sql`false`
  if (includes.some((group) => group.conditions.length === 0)) return sql`true`

  return anyOf(
    includes.map((group) => sql`(${sql.join(group.conditions.map(conditionFilter), sql` and `)})`),
  )
}

export type AffectedQueries = {
  listVersionsOfRuleFrom: typeof listVersionsOfRuleFrom
  listGroupsForRuleVersions: typeof listGroupsForRuleVersions
  listConditionsForRuleVersions: typeof listConditionsForRuleVersions
  listPolicyIdsOfRule: typeof listPolicyIdsOfRule
  listEmployeeIdsMatchingVersionFilter: typeof listEmployeeIdsMatchingVersionFilter
  listEmployeeIdsHoldingPolicies: typeof listEmployeeIdsHoldingPolicies
  listEmployeeIdsWithVersionBetween: typeof listEmployeeIdsWithVersionBetween
}

type Range = { from: IsoDate; today: IsoDate }

export const createAffected = (deps: { queries: AffectedQueries }) => {
  const { queries } = deps

  // Every version of the rule that can still reach `from`, current and superseded: people may hold
  // what an old version gave them, and a new version may start matching new people.
  const versionsFilter = async (
    ex: Executor,
    companyId: string,
    ruleId: string,
    from: IsoDate,
  ): Promise<SQL | undefined> => {
    const versions = await queries.listVersionsOfRuleFrom(ex, companyId, ruleId, from)
    if (versions.length === 0) return undefined

    const versionIds = versions.map((version) => version.id)
    const [groupRows, conditionRows] = await Promise.all([
      queries.listGroupsForRuleVersions(ex, companyId, versionIds),
      queries.listConditionsForRuleVersions(ex, companyId, versionIds),
    ])
    const groups = groupsByRuleVersion(groupRows, conditionRows)

    return anyOf(versions.map((version) => versionPrefilter(groups.get(version.id) ?? [])))
  }

  const ruleAffected = async (
    ex: Executor,
    companyId: string,
    ruleId: string,
    range: Range,
  ): Promise<string[]> => {
    const [filter, policyIds] = await Promise.all([
      versionsFilter(ex, companyId, ruleId, range.from),
      queries.listPolicyIdsOfRule(ex, companyId, ruleId),
    ])

    // A: a current version of the employee passes a version of this rule. B: still holding a
    // policy the rule gave, so the people the edit took it away from are recomputed too.
    const matching =
      filter === undefined
        ? []
        : await queries.listEmployeeIdsMatchingVersionFilter(
            ex,
            companyId,
            { from: range.from, to: range.today },
            filter,
          )
    const holders = await queries.listEmployeeIdsHoldingPolicies(
      ex,
      companyId,
      policyIds,
      range.from,
    )

    return sortedDistinct([...matching, ...holders])
  }

  // Everyone employed at any point of the window: wider than the LLD's "on the default or in a gap"
  // set, which is safe because Recompute is idempotent and writes nothing for an unaffected person.
  // The category decides what changes, not who has to be looked at.
  const categoryAffected = (
    ex: Executor,
    companyId: string,
    _categoryId: string,
    range: Range,
  ): Promise<string[]> =>
    queries.listEmployeeIdsWithVersionBetween(ex, companyId, {
      from: range.from,
      to: range.today,
    })

  return { ruleAffected, categoryAffected }
}

export type Affected = ReturnType<typeof createAffected>
