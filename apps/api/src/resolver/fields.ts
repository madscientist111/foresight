import { isValidIsoDate } from '../lib/dates.js'
import type { Condition, ConditionGroup, ConditionValue, Operator, RuleField } from './types.js'

const EQUALITY: readonly Operator[] = ['is', 'is_not', 'any_of', 'none_of']

// The single source of truth for rule fields: rule validation, the rule editor and matching agree.
export const FIELD_CATALOGUE: Record<
  RuleField,
  {
    operators: readonly Operator[]
    valueType: 'enum' | 'string' | 'id' | 'number' | 'boolean' | 'date'
    values?: readonly string[]
  }
> = {
  employment_type: {
    operators: EQUALITY,
    valueType: 'enum',
    values: ['full_time', 'part_time', 'contractor', 'intern'],
  },
  pay_type: { operators: EQUALITY, valueType: 'enum', values: ['salaried', 'hourly'] },
  position_type: { operators: EQUALITY, valueType: 'enum', values: ['ic', 'manager'] },
  work_mode: { operators: EQUALITY, valueType: 'enum', values: ['remote', 'office', 'hybrid'] },
  country: { operators: EQUALITY, valueType: 'string' },
  state: { operators: EQUALITY, valueType: 'string' },
  department_id: { operators: EQUALITY, valueType: 'id' },
  work_location_id: { operators: EQUALITY, valueType: 'id' },
  group: { operators: EQUALITY, valueType: 'id' },
  position_level: { operators: [...EQUALITY, 'gte', 'lt'], valueType: 'number' },
  tenure_months: { operators: ['gte', 'lt'], valueType: 'number' },
  manages_anyone: { operators: ['is', 'is_not'], valueType: 'boolean' },
  manager_id: { operators: EQUALITY, valueType: 'id' },
  hire_date: { operators: ['before', 'on_or_after'], valueType: 'date' },
}

export const SINGLE_VALUE_OPERATORS: readonly Operator[] = [
  'is',
  'is_not',
  'gte',
  'lt',
  'before',
  'on_or_after',
]

type FieldSpec = (typeof FIELD_CATALOGUE)[RuleField]

const COUNTRY_CODE = /^[A-Z]{2}$/

/**
 * The longest tenure a rule may ask about: 100 years. A larger threshold names no one, and one that
 * reaches back before the calendar would break the date maths that finds its anniversaries.
 */
export const MAX_TENURE_MONTHS = 1200

// A malformed payload can name a field the catalogue does not know, so the lookup stays total.
const specFor = (field: RuleField): FieldSpec | undefined =>
  Object.hasOwn(FIELD_CATALOGUE, field) ? FIELD_CATALOGUE[field] : undefined

const describe = (value: ConditionValue): string => JSON.stringify(value)

const arityProblem = (
  field: RuleField,
  operator: Operator,
  values: readonly ConditionValue[],
): string | null => {
  if (SINGLE_VALUE_OPERATORS.includes(operator)) {
    return values.length === 1 ? null : `${field}: operator ${operator} takes exactly one value`
  }

  return values.length > 0 ? null : `${field}: operator ${operator} needs at least one value`
}

const valueProblem = (field: RuleField, spec: FieldSpec, value: ConditionValue): string | null => {
  switch (spec.valueType) {
    case 'enum': {
      const allowed = spec.values ?? []
      return typeof value === 'string' && allowed.includes(value)
        ? null
        : `${field}: ${describe(value)} is not one of ${allowed.join(', ')}`
    }
    case 'string':
      if (typeof value !== 'string' || value === '') {
        return `${field}: value must be a non-empty string`
      }
      if (field === 'country' && !COUNTRY_CODE.test(value)) {
        return `${field}: value must be a two-letter upper-case country code`
      }
      return null
    case 'id':
      return typeof value === 'string' && value !== ''
        ? null
        : `${field}: value must be a non-empty id`
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `${field}: value must be a number`
      }
      if (field === 'tenure_months' && (!Number.isInteger(value) || value < 0)) {
        return `${field}: value must be a whole number of months, 0 or more`
      }
      if (field === 'tenure_months' && value > MAX_TENURE_MONTHS) {
        return `${field}: value must be at most ${MAX_TENURE_MONTHS} months (100 years)`
      }
      return null
    case 'boolean':
      return typeof value === 'boolean' ? null : `${field}: value must be true or false`
    case 'date':
      return typeof value === 'string' && isValidIsoDate(value)
        ? null
        : `${field}: ${describe(value)} is not a calendar date`
  }
}

export const validateCondition = (condition: Condition): string | null => {
  const { field, operator, values } = condition
  const spec = specFor(field)
  if (spec === undefined) return `${field}: unknown field`
  if (!spec.operators.includes(operator)) return `${field}: operator ${operator} is not allowed`

  const arity = arityProblem(field, operator, values)
  if (arity !== null) return arity

  const problems = values.map((value) => valueProblem(field, spec, value))

  return problems.find((problem) => problem !== null) ?? null
}

const groupProblems = (group: ConditionGroup, groupIndex: number): string[] => {
  const prefix = `group ${groupIndex}: `
  const emptyExclude =
    group.kind === 'exclude' && group.conditions.length === 0
      ? [`${prefix}an exclude group needs at least one condition`]
      : []
  const conditionProblems = group.conditions
    .map((condition) => validateCondition(condition))
    .filter((problem): problem is string => problem !== null)
    .map((problem) => `${prefix}${problem}`)

  return [...emptyExclude, ...conditionProblems]
}

export const validateGroups = (groups: ConditionGroup[]): string[] => {
  const missingInclude = groups.some((group) => group.kind === 'include')
    ? []
    : ['a rule needs at least one include group']

  return [...missingInclude, ...groups.flatMap(groupProblems)]
}
