import type { CompanyContext, EmployeeTimeline, TimelineVersion } from '../../src/derive/types.js'
import type {
  Cardinality,
  Condition,
  ConditionGroup,
  ConditionValue,
  EmployeeSnapshot,
  Operator,
  Override,
  ResolveInput,
  RuleField,
  RuleVersion,
} from '../../src/resolver/types.js'

// Small, explicit builders so each resolver test reads as given/when/then. Every call returns fresh
// objects and fresh arrays, so mutating one fixture can never leak into another.

export const employee = (o: Partial<EmployeeSnapshot> = {}): EmployeeSnapshot => ({
  employeeId: 'emp-1',
  employmentType: 'full_time',
  payType: 'salaried',
  country: 'US',
  state: 'CA',
  departmentId: 'dep-eng',
  workLocationId: null,
  positionType: 'ic',
  positionLevel: 30,
  workMode: 'office',
  managerId: null,
  hireDate: '2020-01-01',
  ...o,
})

export const derived = (o: Partial<ResolveInput['derived']> = {}): ResolveInput['derived'] => ({
  managesAnyone: o.managesAnyone ?? false,
  tenureMonths: o.tenureMonths ?? 0,
  groupIds: [...(o.groupIds ?? [])],
})

export const cond = (
  field: RuleField,
  operator: Operator,
  ...values: ConditionValue[]
): Condition => ({
  field,
  operator,
  values: [...values],
})

export const include = (...conditions: Condition[]): ConditionGroup => ({
  kind: 'include',
  conditions: [...conditions],
})

export const exclude = (...conditions: Condition[]): ConditionGroup => ({
  kind: 'exclude',
  conditions: [...conditions],
})

export const gives = (categoryId: string, ...policyIds: string[]): RuleVersion['policies'] =>
  policyIds.map((policyId) => ({ policyId, categoryId }))

export const rule = (o: Partial<RuleVersion> & { ruleId: string }): RuleVersion => ({
  ruleId: o.ruleId,
  ruleVersionId: o.ruleVersionId ?? `${o.ruleId}-v1`,
  ruleName: o.ruleName ?? o.ruleId,
  version: o.version ?? 1,
  validFrom: o.validFrom ?? '2020-01-01',
  validTo: o.validTo ?? null,
  priority: o.priority ?? null,
  policies: [...(o.policies ?? [])],
  groups: [...(o.groups ?? [include()])],
})

export const pin = (
  policyId: string,
  categoryId: string,
  overrideId = `pin-${policyId}`,
): Override => ({
  overrideId,
  kind: 'pin',
  policyId,
  categoryId,
})

export const block = (
  policyId: string,
  categoryId: string,
  overrideId = `block-${policyId}`,
): Override => ({
  overrideId,
  kind: 'block',
  policyId,
  categoryId,
})

export const category = (
  id: string,
  cardinality: Cardinality,
  defaultPolicyId: string | null = null,
): ResolveInput['categories'][number] => ({ id, cardinality, defaultPolicyId })

export const input = (o: Partial<ResolveInput> = {}): ResolveInput => ({
  date: o.date ?? '2026-12-06',
  employee: o.employee === undefined ? employee() : o.employee,
  derived: derived(o.derived),
  rules: [...(o.rules ?? [])],
  overrides: [...(o.overrides ?? [])],
  categories: [...(o.categories ?? [])],
})

export const version = (o: Partial<TimelineVersion> = {}): TimelineVersion => ({
  ...employee(o),
  versionId: o.versionId ?? 'ver-1',
  validFrom: o.validFrom ?? '2020-01-01',
  validTo: o.validTo ?? null,
})

export const timeline = (o: Partial<EmployeeTimeline> = {}): EmployeeTimeline => ({
  employeeId: o.employeeId ?? 'emp-1',
  versions: [...(o.versions ?? [version()])],
  memberships: (o.memberships ?? []).map((membership) => ({ ...membership })),
  overrides: (o.overrides ?? []).map((override) => ({ ...override })),
  reportRanges: (o.reportRanges ?? []).map((range) => ({ ...range })),
})

export const companyContext = (o: Partial<CompanyContext> = {}): CompanyContext => ({
  categories: (o.categories ?? []).map((entry) => ({ ...entry })),
  defaults: (o.defaults ?? []).map((entry) => ({ ...entry })),
  ruleVersions: (o.ruleVersions ?? []).map((entry) => ({
    ...entry,
    policies: [...entry.policies],
    groups: [...entry.groups],
  })),
})

const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0

  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Deterministic Fisher-Yates on a copy: same seed -> same order, so a failing shuffle test reproduces.
export const shuffled = <T>(xs: readonly T[], seed: number): T[] => {
  const random = mulberry32(seed)
  const out = [...xs]

  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    const left = out[i]
    const right = out[j]
    if (left === undefined || right === undefined) continue
    out[i] = right
    out[j] = left
  }

  return out
}
