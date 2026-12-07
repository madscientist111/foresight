import type {
  AssignmentSource,
  Cardinality,
  CategoryDecision,
  ConditionValue,
  EmploymentStatus,
  JobStatus,
  MeResponse,
  Step,
} from '@foresight/contracts'
import { countryName, formatDate, tenureText } from './format'
import type { Lookups } from './lookups'

// The only place engine terms become HR words (design.md section 7). Screens never spell a
// field key, an enum key or an outcome themselves.

// Rule fields arrive in snake case (`department_id`), employee attributes in camel case
// (`departmentId`); both read the same.
const toSnake = (field: string) => field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)

const FIELD_LABELS: Record<string, string> = {
  employment_type: 'Employment type',
  pay_type: 'Pay type',
  position_type: 'Role type',
  position_level: 'Level',
  work_mode: 'Work mode',
  country: 'Country',
  state: 'State',
  department_id: 'Department',
  work_location_id: 'Location',
  group: 'Group',
  tenure_months: 'Time at company',
  manages_anyone: 'Manages people',
  manager_id: 'Manager',
  hire_date: 'Hire date',
}

const humanise = (key: string) => {
  const words = key.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export const fieldLabel = (field: string) => {
  const key = toSnake(field)
  return FIELD_LABELS[key] ?? humanise(key)
}

const OPERATOR_LABELS: Record<string, string> = {
  is: 'is',
  is_not: 'is not',
  any_of: 'is any of',
  none_of: 'is none of',
  gte: 'at least',
  lt: 'under',
  before: 'before',
  on_or_after: 'on or after',
}

export const operatorLabel = (operator: string) =>
  OPERATOR_LABELS[operator] ?? operator.replace(/_/g, ' ')

const ENUM_LABELS: Record<string, string> = {
  full_time: 'Full time',
  part_time: 'Part time',
  contractor: 'Contractor',
  intern: 'Intern',
  salaried: 'Salaried',
  hourly: 'Hourly',
  ic: 'Individual contributor',
  manager: 'Manager',
  remote: 'Remote',
  office: 'Office',
  hybrid: 'Hybrid',
}

type IdLookup = keyof Pick<Lookups, 'departments' | 'workLocations' | 'groups' | 'employees'>

const ID_FIELDS: Record<string, IdLookup> = {
  department_id: 'departments',
  work_location_id: 'workLocations',
  group: 'groups',
  manager_id: 'employees',
}

/** True when the field's values are record ids (department, location, group, manager). */
export const isIdField = (field: string) => toSnake(field) in ID_FIELDS

/** One value in HR words; an id without lookups comes back as null (the caller hides it). */
const idValueLabel = (field: string, value: ConditionValue, lookups?: Lookups) => {
  const lookup = ID_FIELDS[toSnake(field)]
  if (!lookup) return null
  return lookups?.[lookup].get(String(value)) ?? null
}

export const valueLabel = (field: string, value: ConditionValue, lookups?: Lookups): string => {
  const key = toSnake(field)
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (key in ID_FIELDS) return idValueLabel(key, value, lookups) ?? 'Unknown'
  if (key === 'country') return countryName(String(value))
  if (key === 'tenure_months') return tenureText(Number(value))
  if (key === 'hire_date' && typeof value === 'string') return formatDate(value)
  if (typeof value === 'string') return ENUM_LABELS[value] ?? value
  return String(value)
}

type ConditionLike = { field: string; operator: string; values: ConditionValue[] }

/** "State is CA", "Department is Engineering"; an id without lookups: "Department matches". */
export const conditionText = (condition: ConditionLike, lookups?: Lookups) => {
  const field = fieldLabel(condition.field)
  if (isIdField(condition.field) && !lookups) return `${field} matches`
  const values = condition.values.map((value) => valueLabel(condition.field, value, lookups))
  return `${field} ${operatorLabel(condition.operator)} ${values.join(', ')}`
}

export const outcomeLabel = (outcome: CategoryDecision['outcome']) => {
  switch (outcome) {
    case 'gap':
    case 'none':
      return 'No policy'
    case 'default':
      return 'Company default'
    case 'pinned':
      return 'Set by HR'
    case 'picked':
    case 'all_matches':
      return 'From a rule'
  }
}

export const sourceLabel = (source: AssignmentSource) => {
  switch (source) {
    case 'rule':
      return 'From a rule'
    case 'override':
      return 'Set by HR'
    case 'default':
      return 'Company default'
  }
}

export const stepLabel = (step: Step | 'pin') => {
  switch (step) {
    case 'specificity':
      return 'More specific rule'
    case 'priority':
      return 'Higher priority'
    case 'effective_date':
      return 'Started earlier'
    case 'rule_id':
      return 'Created first'
    case 'pin':
      return 'Overruled by HR'
  }
}

export const jobStatusLabel = (status: JobStatus) => {
  switch (status) {
    case 'queued':
      return 'Waiting'
    case 'running':
      return 'Updating'
    case 'done':
      return 'Done'
    case 'failed':
      return 'Update failed'
    case 'merged':
      return 'Combined with another update'
  }
}

export const employmentStatusLabel = (
  status: EmploymentStatus,
  version: { validFrom: string } | null | undefined,
) => {
  switch (status) {
    case 'employed':
      return 'Employed'
    case 'not_started':
      return version ? `Starts ${formatDate(version.validFrom)}` : 'Not started yet'
    case 'ended':
      return 'Left'
  }
}

export const roleLabel = (role: MeResponse['role']) => {
  switch (role) {
    case 'owner':
      return 'Owner'
    case 'hr_admin':
      return 'HR admin'
    case 'employee':
      return 'Employee'
  }
}

export const cardinalityLabel = (cardinality: Cardinality) =>
  cardinality === 'one' ? 'One per person' : 'Any number'

export const overlapOutcomeLabel = (outcome: 'wins' | 'loses' | 'tie') => {
  switch (outcome) {
    case 'wins':
      return 'This rule wins'
    case 'loses':
      return 'The other rule wins'
    case 'tie':
      return 'Tie: needs a priority'
  }
}

export const computedLabel = (computed: 'stored' | 'resolved') =>
  computed === 'resolved' ? 'Forecast (from today’s records)' : null

export const versionLabel = (version: number) => `Version ${version}`

export const conditionGroupLabel = (kind: 'include' | 'exclude') =>
  kind === 'include' ? 'People who match' : 'Except'
