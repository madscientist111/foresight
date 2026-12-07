import {
  RuleDraftSchema,
  type ConditionValue,
  type RuleDetail,
  type RuleDraft,
  type RuleField,
  type RulePreviewChange,
  type RuleVersionView,
} from '@foresight/contracts'
import { addDays } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'

// The rule editor keeps the draft as plain form values (strings for the inputs, an empty string =
// not picked yet). These pure helpers turn them into the API draft; a draft is null until every
// condition is complete and the contract schema accepts it.

export type ConditionValues = {
  key: string
  field: string
  operator: string
  values: ConditionValue[]
}

export type GroupValues = {
  key: string
  kind: 'include' | 'exclude'
  conditions: ConditionValues[]
}

export type RuleFormValues = {
  name: string
  policyIds: string[]
  validFrom: string
  /** The last day the rule applies (inclusive); '' = no end date. */
  lastDay: string
  priority: string
  groups: GroupValues[]
}

let nextKey = 0
export const newKey = () => {
  nextKey += 1
  return `k${nextKey}`
}

export const emptyCondition = (): ConditionValues => ({
  key: newKey(),
  field: '',
  operator: '',
  values: [],
})

export const emptyGroup = (kind: 'include' | 'exclude'): GroupValues => ({
  key: newKey(),
  kind,
  conditions: [emptyCondition()],
})

export const emptyRule = (today: string): RuleFormValues => ({
  name: '',
  policyIds: [],
  validFrom: today,
  lastDay: '',
  priority: '',
  groups: [emptyGroup('include')],
})

/** Operators that take a list of values; every other operator takes exactly one. */
export const isMultiOperator = (operator: string) => operator === 'any_of' || operator === 'none_of'

/**
 * The version HR edits: the one live today, else the next one to start, else the last one.
 * `versions` are the rule's current (not superseded) versions.
 */
export const baseVersion = (
  versions: RuleVersionView[],
  today: string,
): RuleVersionView | undefined => {
  const sorted = versions.toSorted((a, b) => a.validFrom.localeCompare(b.validFrom))
  const live = sorted.find(
    (version) =>
      version.validFrom <= today && (version.validTo === null || version.validTo > today),
  )
  return live ?? sorted.find((version) => version.validFrom > today) ?? sorted.at(-1)
}

export const ruleToForm = (rule: RuleDetail, today: string): RuleFormValues => {
  const base = baseVersion(rule.versions, today)
  if (!base) return { ...emptyRule(today), name: rule.name }
  const validFrom = base.validFrom > today ? base.validFrom : today
  const lastDay = base.validTo && base.validTo > validFrom ? addDays(base.validTo, -1) : ''
  return {
    name: rule.name,
    policyIds: base.policyIds,
    validFrom,
    lastDay,
    priority: base.priority === null ? '' : String(base.priority),
    groups: base.groups.map((group) => ({
      key: newKey(),
      kind: group.kind,
      conditions: group.conditions.map((condition) => ({ key: newKey(), ...condition })),
    })),
  }
}

/** Why a condition is not ready yet, in HR words; null when it is complete. */
export const conditionError = (condition: ConditionValues): string | null => {
  if (!condition.field) return 'Pick what to check.'
  if (!condition.operator) return 'Pick how to compare.'
  if (condition.values.length === 0) return 'Pick a value.'
  if (!isMultiOperator(condition.operator) && condition.values.length !== 1)
    return 'Pick exactly one value.'
  return null
}

/** Two policies of one category where each person has exactly one: the category's name. */
export const doubledCategory = (policyIds: string[], lookups: Lookups): string | null => {
  const seen = new Set<string>()
  for (const id of policyIds) {
    const policy = lookups.policies.get(id)
    if (!policy) continue
    const category = lookups.categories.get(policy.categoryId)
    if (category?.cardinality !== 'one') continue
    if (seen.has(category.id)) return category.name
    seen.add(category.id)
  }
  return null
}

const priorityOf = (text: string): number | null | undefined => {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  return Number.isInteger(value) && value >= 0 ? value : undefined
}

export const priorityError = (text: string) =>
  priorityOf(text) === undefined ? 'A whole number, 0 or more.' : null

export const lastDayError = (values: Pick<RuleFormValues, 'validFrom' | 'lastDay'>) =>
  values.lastDay && values.validFrom && values.lastDay < values.validFrom
    ? 'The last day must be on or after the start date.'
    : null

/** The API draft for the form values, or null while anything is missing or wrong. */
export const draftOf = (values: RuleFormValues, lookups: Lookups): RuleDraft | null => {
  if (values.policyIds.length === 0) return null
  if (doubledCategory(values.policyIds, lookups)) return null
  if (!values.groups.some((group) => group.kind === 'include')) return null
  const conditions = values.groups.flatMap((group) => group.conditions)
  if (conditions.some((condition) => conditionError(condition) !== null)) return null
  const priority = priorityOf(values.priority)
  if (priority === undefined || lastDayError(values)) return null
  const parsed = RuleDraftSchema.safeParse({
    name: values.name.trim(),
    policyIds: values.policyIds,
    validFrom: values.validFrom,
    validTo: values.lastDay ? addDays(values.lastDay, 1) : null,
    priority,
    groups: values.groups.map((group) => ({
      kind: group.kind,
      conditions: group.conditions.map(({ field, operator, values: picked }) => ({
        field,
        operator,
        values: picked,
      })),
    })),
  })
  return parsed.success ? parsed.data : null
}

/** What the live preview still needs, in one sentence; null when the draft is ready. */
export const missingText = (values: RuleFormValues) => {
  if (!values.name.trim()) return 'Give the rule a name to see who it affects.'
  return 'Add a policy and a condition to see who this rule affects.'
}

export const fieldOf = (fields: RuleField[], key: string) =>
  fields.find((field) => field.field === key)

// "Who changes": one row per (category, from -> to), biggest first.

export type ChangeGroup = {
  key: string
  categoryId: string
  fromPolicyIds: string[]
  toPolicyIds: string[]
  employeeIds: string[]
}

export const groupChanges = (changes: RulePreviewChange[]): ChangeGroup[] => {
  const groups = new Map<string, ChangeGroup>()
  for (const change of changes) {
    const key = `${change.categoryId}|${change.fromPolicyIds.join(',')}|${change.toPolicyIds.join(',')}`
    const group = groups.get(key) ?? {
      key,
      categoryId: change.categoryId,
      fromPolicyIds: change.fromPolicyIds,
      toPolicyIds: change.toPolicyIds,
      employeeIds: [],
    }
    group.employeeIds.push(change.employeeId)
    groups.set(key, group)
  }
  return [...groups.values()].toSorted((a, b) => b.employeeIds.length - a.employeeIds.length)
}

export const affectedCount = (changes: RulePreviewChange[]) =>
  new Set(changes.map((change) => change.employeeId)).size

export const policyNames = (ids: string[], lookups: Lookups) =>
  ids.map((id) => lookups.policies.get(id)?.name ?? 'A policy')
