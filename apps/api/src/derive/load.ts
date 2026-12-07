import { listCategories } from '../db/queries/categories.queries.js'
import { listCurrentDefaults } from '../db/queries/category_defaults.queries.js'
import {
  listCurrentReportRangesForManagers,
  listCurrentVersionsForEmployees,
  type ReportRange,
} from '../db/queries/employee_versions.queries.js'
import { listCurrentMembershipsForEmployees } from '../db/queries/group_memberships.queries.js'
import { listCurrentOverridesForEmployees } from '../db/queries/overrides.queries.js'
import { listGroupsForCurrentRuleVersions } from '../db/queries/rule_condition_groups.queries.js'
import { listConditionsForCurrentRuleVersions } from '../db/queries/rule_conditions.queries.js'
import {
  listPoliciesForCurrentRuleVersions,
  type RuleVersionPolicyRef,
} from '../db/queries/rule_version_policies.queries.js'
import {
  listCurrentRuleVersionsWithNames,
  type RuleVersionWithName,
} from '../db/queries/rule_versions.queries.js'
import type {
  EmployeeVersion,
  GroupMembership,
  Override as OverrideRow,
  RuleCondition,
  RuleConditionGroup,
} from '../db/schema/index.js'
import type { Category, CategoryDefault } from '../db/schema/reference.js'
import type { Executor } from '../db/types.js'
import type { IsoDate } from '../lib/dates.js'
import { FIELD_CATALOGUE } from '../resolver/fields.js'
import type {
  Condition,
  ConditionGroup,
  ConditionValue,
  Operator,
  ResolveInput,
  RuleField,
  RuleVersion,
} from '../resolver/types.js'
import { buildInput } from './build.js'
import type { CompanyContext, EmployeeTimeline } from './types.js'

export type { ReportRange, RuleVersionPolicyRef, RuleVersionWithName }

// Plain functions rather than grouped objects: Recompute and previews pass their own set (a draft,
// or a counter around one query), so a loader must never reach past its dependencies.
export type DeriveQueries = {
  listCategories: typeof listCategories
  listCurrentDefaults: typeof listCurrentDefaults
  listCurrentRuleVersionsWithNames: typeof listCurrentRuleVersionsWithNames
  listPoliciesForCurrentRuleVersions: typeof listPoliciesForCurrentRuleVersions
  listGroupsForCurrentRuleVersions: typeof listGroupsForCurrentRuleVersions
  listConditionsForCurrentRuleVersions: typeof listConditionsForCurrentRuleVersions
  listCurrentVersionsForEmployees: typeof listCurrentVersionsForEmployees
  listCurrentReportRangesForManagers: typeof listCurrentReportRangesForManagers
  listCurrentMembershipsForEmployees: typeof listCurrentMembershipsForEmployees
  listCurrentOverridesForEmployees: typeof listCurrentOverridesForEmployees
}

export const deriveQueries: DeriveQueries = {
  listCategories,
  listCurrentDefaults,
  listCurrentRuleVersionsWithNames,
  listPoliciesForCurrentRuleVersions,
  listGroupsForCurrentRuleVersions,
  listConditionsForCurrentRuleVersions,
  listCurrentVersionsForEmployees,
  listCurrentReportRangesForManagers,
  listCurrentMembershipsForEmployees,
  listCurrentOverridesForEmployees,
}

// Code-unit order (never localeCompare) keeps every sort here reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const compareNumbers = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1)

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

const categoryOf = (row: Category): CompanyContext['categories'][number] => ({
  id: row.id,
  key: row.key,
  cardinality: row.cardinality,
})

const defaultOf = (row: CategoryDefault): CompanyContext['defaults'][number] => ({
  categoryId: row.categoryId,
  policyId: row.policyId,
  validFrom: row.validFrom,
  validTo: row.validTo,
})

const isCatalogueField = (field: string): field is RuleField =>
  Object.hasOwn(FIELD_CATALOGUE, field)

const isCatalogueOperator = (field: RuleField, operator: string): operator is Operator =>
  FIELD_CATALOGUE[field].operators.some((allowed) => allowed === operator)

const isConditionValue = (value: unknown): value is ConditionValue =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

// A stored value array is unknown[]; anything but JSON scalars cannot come from a valid condition.
const conditionValuesOf = (values: readonly unknown[]): ConditionValue[] | null => {
  const scalars = values.filter(isConditionValue)

  return scalars.length === values.length ? scalars : null
}

const describeCondition = (row: RuleCondition): string =>
  JSON.stringify({ field: row.field, operator: row.operator, values: row.values })

const invalidCondition = (row: RuleCondition, problem: string): Error =>
  new Error(
    `rule version ${row.ruleVersionId}: ${problem} in condition ${row.id}: ${describeCondition(row)}`,
  )

// A condition the catalogue refuses would silently match nobody, so corrupt data fails loudly here
// instead of resolving the company on a rule that no longer means what HR wrote.
const conditionOf = (row: RuleCondition): Condition => {
  if (!isCatalogueField(row.field)) throw invalidCondition(row, `unknown field "${row.field}"`)
  if (!isCatalogueOperator(row.field, row.operator)) {
    throw invalidCondition(row, `operator "${row.operator}" is not allowed on ${row.field}`)
  }

  const values = conditionValuesOf(row.values)
  if (values === null) throw invalidCondition(row, 'values must be strings, numbers or booleans')

  return { field: row.field, operator: row.operator, values }
}

const GROUP_KIND_ORDER: Record<ConditionGroup['kind'], number> = { include: 0, exclude: 1 }

// The builders number include and exclude groups independently from position 0, so position alone
// cannot order them: include groups come first, then exclude groups, each by position.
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

const groupsByRuleVersionId = (
  groups: readonly RuleConditionGroup[],
  conditions: readonly RuleCondition[],
): Map<string, ConditionGroup[]> => {
  const groupsByRuleVersion = groupBy(groups, (group) => group.ruleVersionId)
  const conditionsByGroup = groupBy(conditions, (condition) => condition.groupId)
  const assembled = new Map<string, ConditionGroup[]>()

  for (const [ruleVersionId, versionGroups] of groupsByRuleVersion) {
    assembled.set(
      ruleVersionId,
      versionGroups
        .toSorted(byGroupOrder)
        .map((group) => groupOf(group, conditionsByGroup.get(group.id) ?? [])),
    )
  }

  return assembled
}

const byPolicyId = (a: { policyId: string }, b: { policyId: string }): number =>
  compareStrings(a.policyId, b.policyId)

const policiesOf = (rows: readonly RuleVersionPolicyRef[]): RuleVersion['policies'] =>
  rows.toSorted(byPolicyId).map(({ policyId, categoryId }) => ({ policyId, categoryId }))

// A rule version without policies stays in the context: it still explains why nothing was picked.
const ruleVersionOf = (
  row: RuleVersionWithName,
  policies: readonly RuleVersionPolicyRef[],
  groups: readonly ConditionGroup[],
): RuleVersion => ({
  ruleId: row.ruleId,
  ruleVersionId: row.id,
  ruleName: row.ruleName,
  version: row.version,
  validFrom: row.validFrom,
  validTo: row.validTo,
  priority: row.priority,
  policies: policiesOf(policies),
  groups: [...groups],
})

const ruleVersionsOf = (
  rows: readonly RuleVersionWithName[],
  policies: readonly RuleVersionPolicyRef[],
  groups: readonly RuleConditionGroup[],
  conditions: readonly RuleCondition[],
): RuleVersion[] => {
  const policiesByRuleVersion = groupBy(policies, (policy) => policy.ruleVersionId)
  const groupsByRuleVersion = groupsByRuleVersionId(groups, conditions)

  return rows.map((row) =>
    ruleVersionOf(
      row,
      policiesByRuleVersion.get(row.id) ?? [],
      groupsByRuleVersion.get(row.id) ?? [],
    ),
  )
}

const byVersionDate = (a: EmployeeVersion, b: EmployeeVersion): number =>
  compareStrings(a.validFrom, b.validFrom) || compareStrings(a.id, b.id)

const versionOf = (row: EmployeeVersion): EmployeeTimeline['versions'][number] => ({
  employeeId: row.employeeId,
  versionId: row.id,
  validFrom: row.validFrom,
  validTo: row.validTo,
  employmentType: row.employmentType,
  payType: row.payType,
  country: row.country,
  state: row.state,
  departmentId: row.departmentId,
  workLocationId: row.workLocationId,
  positionType: row.positionType,
  positionLevel: row.positionLevel,
  workMode: row.workMode,
  managerId: row.managerId,
  hireDate: row.hireDate,
})

const membershipOf = (row: GroupMembership): EmployeeTimeline['memberships'][number] => ({
  groupId: row.groupId,
  validFrom: row.validFrom,
  validTo: row.validTo,
})

const overrideOf = (row: OverrideRow): EmployeeTimeline['overrides'][number] => ({
  overrideId: row.id,
  kind: row.kind,
  policyId: row.policyId,
  categoryId: row.categoryId,
  validFrom: row.validFrom,
  validTo: row.validTo,
})

const reportRangeOf = (row: ReportRange): EmployeeTimeline['reportRanges'][number] => ({
  validFrom: row.validFrom,
  validTo: row.validTo,
})

const emptyTimeline = (employeeId: string): EmployeeTimeline => ({
  employeeId,
  versions: [],
  memberships: [],
  overrides: [],
  reportRanges: [],
})

// The queries order every batch by (employeeId, validFrom, id), so mapping keeps their order.
const timelineOf = (
  employeeId: string,
  versions: readonly EmployeeVersion[],
  memberships: readonly GroupMembership[],
  overrides: readonly OverrideRow[],
  reportRanges: readonly ReportRange[],
): EmployeeTimeline => ({
  employeeId,
  versions: versions.toSorted(byVersionDate).map(versionOf),
  memberships: memberships.map(membershipOf),
  overrides: overrides.map(overrideOf),
  reportRanges: reportRanges.map(reportRangeOf),
})

export const createDerive = (deps: { queries: DeriveQueries }) => {
  const { queries } = deps

  const loadCompanyContext = async (ex: Executor, companyId: string): Promise<CompanyContext> => {
    const [categories, defaults, ruleVersions, policies, groups, conditions] = await Promise.all([
      queries.listCategories(ex, companyId),
      queries.listCurrentDefaults(ex, companyId),
      queries.listCurrentRuleVersionsWithNames(ex, companyId),
      queries.listPoliciesForCurrentRuleVersions(ex, companyId),
      queries.listGroupsForCurrentRuleVersions(ex, companyId),
      queries.listConditionsForCurrentRuleVersions(ex, companyId),
    ])

    return {
      categories: categories.map(categoryOf),
      defaults: defaults.map(defaultOf),
      ruleVersions: ruleVersionsOf(ruleVersions, policies, groups, conditions),
    }
  }

  // Four queries however many employees are asked for: Recompute loads a company in one go.
  const loadEmployeeTimelines = async (
    ex: Executor,
    companyId: string,
    employeeIds: string[],
  ): Promise<Map<string, EmployeeTimeline>> => {
    const ids = [...new Set(employeeIds)]

    const [versions, memberships, overrides, reportRanges] = await Promise.all([
      queries.listCurrentVersionsForEmployees(ex, companyId, ids),
      queries.listCurrentMembershipsForEmployees(ex, companyId, ids),
      queries.listCurrentOverridesForEmployees(ex, companyId, ids),
      queries.listCurrentReportRangesForManagers(ex, companyId, ids),
    ])

    const versionsByEmployee = groupBy(versions, (row) => row.employeeId)
    const membershipsByEmployee = groupBy(memberships, (row) => row.employeeId)
    const overridesByEmployee = groupBy(overrides, (row) => row.employeeId)
    const reportRangesByManager = groupBy(reportRanges, (row) => row.managerId)

    return new Map(
      ids.map((id): [string, EmployeeTimeline] => [
        id,
        timelineOf(
          id,
          versionsByEmployee.get(id) ?? [],
          membershipsByEmployee.get(id) ?? [],
          overridesByEmployee.get(id) ?? [],
          reportRangesByManager.get(id) ?? [],
        ),
      ]),
    )
  }

  // One employee is the batch of one: an unknown id gets the same empty timeline the batch builds.
  const loadEmployeeTimeline = async (
    ex: Executor,
    companyId: string,
    employeeId: string,
  ): Promise<EmployeeTimeline> =>
    (await loadEmployeeTimelines(ex, companyId, [employeeId])).get(employeeId) ??
    emptyTimeline(employeeId)

  const derive = async (
    ex: Executor,
    companyId: string,
    employeeId: string,
    date: IsoDate,
  ): Promise<ResolveInput> => {
    const [context, timeline] = await Promise.all([
      loadCompanyContext(ex, companyId),
      loadEmployeeTimeline(ex, companyId, employeeId),
    ])

    return buildInput(context, timeline, date)
  }

  return { loadCompanyContext, loadEmployeeTimeline, loadEmployeeTimelines, derive }
}

export type Derive = ReturnType<typeof createDerive>
