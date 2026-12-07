import { FIELD_CATALOGUE } from './fields.js'
import type {
  Condition,
  ConditionCheck,
  ConditionGroup,
  ConditionValue,
  EmployeeSnapshot,
  Operator,
  ResolveInput,
  RuleField,
  RuleVersion,
} from './types.js'

type Derived = ResolveInput['derived']
type Actual = ConditionCheck['actual']

// One lookup for "what did this employee have on that date", so matching, the rule catalogue and the
// explain view can never drift apart.
const ACTUAL_VALUE: Record<RuleField, (employee: EmployeeSnapshot, derived: Derived) => Actual> = {
  employment_type: (employee) => employee.employmentType,
  pay_type: (employee) => employee.payType,
  country: (employee) => employee.country,
  state: (employee) => employee.state,
  department_id: (employee) => employee.departmentId,
  work_location_id: (employee) => employee.workLocationId,
  position_type: (employee) => employee.positionType,
  position_level: (employee) => employee.positionLevel,
  work_mode: (employee) => employee.workMode,
  manager_id: (employee) => employee.managerId,
  hire_date: (employee) => employee.hireDate,
  manages_anyone: (_employee, derived) => derived.managesAnyone,
  tenure_months: (_employee, derived) => derived.tenureMonths,
  // A sorted copy: the derived list belongs to the caller and checks are shown back to it.
  group: (_employee, derived) => derived.groupIds.toSorted(),
}

const actualValue = (field: RuleField, employee: EmployeeSnapshot, derived: Derived): Actual => {
  const lookup = Object.hasOwn(ACTUAL_VALUE, field) ? ACTUAL_VALUE[field] : undefined

  return lookup === undefined ? null : lookup(employee, derived)
}

const isAllowedOperator = (field: RuleField, operator: Operator): boolean =>
  Object.hasOwn(FIELD_CATALOGUE, field) && FIELD_CATALOGUE[field].operators.includes(operator)

const isNumber = (value: ConditionValue | null | undefined): value is number =>
  typeof value === 'number'

const isText = (value: ConditionValue | null | undefined): value is string =>
  typeof value === 'string'

const gte = (actual: ConditionValue | null, value: ConditionValue | undefined): boolean =>
  isNumber(actual) && isNumber(value) && actual >= value

const lt = (actual: ConditionValue | null, value: ConditionValue | undefined): boolean =>
  isNumber(actual) && isNumber(value) && actual < value

const before = (actual: ConditionValue | null, value: ConditionValue | undefined): boolean =>
  isText(actual) && isText(value) && actual < value

const onOrAfter = (actual: ConditionValue | null, value: ConditionValue | undefined): boolean =>
  isText(actual) && isText(value) && actual >= value

// Scalar matching. A missing value (null state, no manager) fails every positive operator and
// passes the negative ones, which is what the HR rules expect.
const evaluate = (
  operator: Operator,
  actual: ConditionValue | null,
  values: readonly ConditionValue[],
): boolean => {
  const [first] = values

  switch (operator) {
    case 'is':
      return actual === first
    case 'is_not':
      return actual !== first
    case 'any_of':
      return values.some((value) => value === actual)
    case 'none_of':
      return !values.some((value) => value === actual)
    case 'gte':
      return gte(actual, first)
    case 'lt':
      return lt(actual, first)
    case 'before':
      return before(actual, first)
    case 'on_or_after':
      return onOrAfter(actual, first)
  }
}

const isGroupMember = (groups: readonly ConditionValue[], value: ConditionValue): boolean =>
  groups.some((group) => group === value)

// `group` asks about membership in the derived group list, so its actual value is the whole list.
const evaluateGroup = (
  operator: Operator,
  actual: readonly ConditionValue[],
  values: readonly ConditionValue[],
): boolean => {
  const anyMatch = values.some((value) => isGroupMember(actual, value))

  switch (operator) {
    case 'is':
    case 'any_of':
      return anyMatch
    case 'is_not':
    case 'none_of':
      return !anyMatch
    default:
      // Ordering operators make no sense on a set of group ids; validation refuses them earlier.
      return false
  }
}

const passedFor = (condition: Condition, actual: Actual): boolean => {
  const { field, operator, values } = condition
  if (!isAllowedOperator(field, operator)) return false

  if (field === 'group') return Array.isArray(actual) && evaluateGroup(operator, actual, values)

  return evaluate(operator, Array.isArray(actual) ? null : actual, values)
}

export const checkCondition = (
  condition: Condition,
  employee: EmployeeSnapshot,
  derived: Derived,
): { actual: Actual; passed: boolean } => {
  const actual = actualValue(condition.field, employee, derived)

  return { actual, passed: passedFor(condition, actual) }
}

const checkOf = (
  condition: Condition,
  group: ConditionGroup,
  groupIndex: number,
  employee: EmployeeSnapshot,
  derived: Derived,
): ConditionCheck => {
  const { actual, passed } = checkCondition(condition, employee, derived)

  return {
    groupIndex,
    groupKind: group.kind,
    field: condition.field,
    operator: condition.operator,
    values: [...condition.values],
    actual,
    passed,
  }
}

// A rule matches when ANY include group matches and NO exclude group does; specificity is the size
// of the largest matching include group, never of an exclude group.
export const matchRule = (
  rule: Pick<RuleVersion, 'groups'>,
  employee: EmployeeSnapshot,
  derived: Derived,
): { matched: boolean; specificity: number; checks: ConditionCheck[] } => {
  const groups = rule.groups.map((group, groupIndex) => {
    const checks = group.conditions.map((condition) =>
      checkOf(condition, group, groupIndex, employee, derived),
    )

    return { kind: group.kind, size: checks.length, passed: checks.every((c) => c.passed), checks }
  })

  const includeSizes = groups
    .filter((group) => group.kind === 'include' && group.passed)
    .map((group) => group.size)
  const excluded = groups.some((group) => group.kind === 'exclude' && group.passed)
  const matched = includeSizes.length > 0 && !excluded
  const specificity = matched
    ? includeSizes.reduce((largest, size) => Math.max(largest, size), 0)
    : 0

  return { matched, specificity, checks: groups.flatMap((group) => group.checks) }
}
