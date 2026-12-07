import type { IsoDate } from '../lib/dates.js'

export type Cardinality = 'one' | 'many'
export type RuleField =
  | 'employment_type'
  | 'pay_type'
  | 'country'
  | 'state'
  | 'department_id'
  | 'work_location_id'
  | 'position_type'
  | 'position_level'
  | 'work_mode'
  | 'manager_id'
  | 'manages_anyone'
  | 'tenure_months'
  | 'hire_date'
  | 'group'
export type Operator =
  'is' | 'is_not' | 'any_of' | 'none_of' | 'gte' | 'lt' | 'before' | 'on_or_after'
export type ConditionValue = string | number | boolean

export type EmployeeSnapshot = {
  employeeId: string
  employmentType: 'full_time' | 'part_time' | 'contractor' | 'intern'
  payType: 'salaried' | 'hourly'
  country: string
  state: string | null
  departmentId: string
  workLocationId: string | null
  positionType: 'ic' | 'manager'
  positionLevel: number
  workMode: 'remote' | 'office' | 'hybrid'
  managerId: string | null
  hireDate: IsoDate
}

export type Condition = { field: RuleField; operator: Operator; values: ConditionValue[] }
export type ConditionGroup = { kind: 'include' | 'exclude'; conditions: Condition[] }

export type RuleVersion = {
  // a rule version LIVE on input.date (derive filters by date)
  ruleId: string
  ruleVersionId: string
  ruleName: string
  version: number
  validFrom: IsoDate
  validTo: IsoDate | null
  priority: number | null
  policies: { policyId: string; categoryId: string }[]
  groups: ConditionGroup[]
}

export type Override = {
  // an override ACTIVE on input.date
  overrideId: string
  kind: 'pin' | 'block'
  policyId: string
  categoryId: string
}

export type ResolveInput = {
  date: IsoDate
  employee: EmployeeSnapshot | null // null = not employed on date -> resolve returns []
  derived: { managesAnyone: boolean; tenureMonths: number; groupIds: string[] }
  rules: RuleVersion[]
  overrides: Override[]
  categories: { id: string; cardinality: Cardinality; defaultPolicyId: string | null }[]
}

export type Step = 'specificity' | 'priority' | 'effective_date' | 'rule_id'

export type ConditionCheck = {
  groupIndex: number
  groupKind: 'include' | 'exclude'
  field: RuleField
  operator: Operator
  values: ConditionValue[]
  actual: ConditionValue | ConditionValue[] | null // what the employee had on that date
  passed: boolean
}

export type Candidate = {
  ruleId: string // added: needed for the last tie-break and for explain
  ruleName: string // added: stored so an old reason stays readable
  ruleVersionId: string
  policyId: string
  specificity: number
  priority: number | null
  validFrom: IsoDate
  checks: ConditionCheck[]
  lostAt?: Step | 'pin'
}

export type CategoryDecision = {
  categoryId: string
  outcome: 'picked' | 'pinned' | 'default' | 'gap' | 'all_matches' | 'none'
  policies: {
    policyId: string
    source: 'rule' | 'override' | 'default'
    ruleVersionIds: string[]
  }[]
  decidedAt?: Step
  winnerIsArbitrary: boolean
  candidates: Candidate[]
  blocked: string[]
}
