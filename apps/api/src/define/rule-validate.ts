import type { FieldError, RuleDraft } from '@foresight/contracts'
import type { DraftVersion } from '../derive/draft.js'
import { validateGroups } from '../resolver/fields.js'
import type { ConditionGroup, ConditionValue, Operator, RuleField } from '../resolver/types.js'

export type DraftReferences = {
  departmentIds: ReadonlySet<string>
  workLocationIds: ReadonlySet<string>
  groupIds: ReadonlySet<string>
  employeeIds: ReadonlySet<string>
  policies: ReadonlyMap<string, { categoryId: string; archived: boolean }>
  categories: ReadonlyMap<string, { cardinality: 'one' | 'many' }>
}

export type DraftProblem = {
  code: 'invalid_rule' | 'two_policies_one_category'
  detail: string
  errors: FieldError[]
}

const GROUPS_PATH = 'body.draft.groups'
const POLICIES_PATH = 'body.draft.policyIds'

const groupPath = (groupIndex: number, conditionIndex: number): string =>
  `${GROUPS_PATH}.${groupIndex}.conditions.${conditionIndex}.values`

// The draft schema keeps field and operator as plain strings on purpose (they are business errors,
// not schema errors); the resolver's catalogue is what decides whether they mean anything.
const groupsOf = (draft: RuleDraft): ConditionGroup[] =>
  draft.groups.map((group) => ({
    kind: group.kind,
    conditions: group.conditions.map((condition) => ({
      field: condition.field as RuleField,
      operator: condition.operator as Operator,
      values: [...condition.values],
    })),
  }))

const NOUNS: Record<'department_id' | 'work_location_id' | 'group' | 'manager_id', string> = {
  department_id: 'department',
  work_location_id: 'work location',
  group: 'group',
  manager_id: 'employee',
}

const isIdField = (field: RuleField): field is keyof typeof NOUNS => Object.hasOwn(NOUNS, field)

const idsOf = (field: keyof typeof NOUNS, refs: DraftReferences): ReadonlySet<string> => {
  switch (field) {
    case 'department_id':
      return refs.departmentIds
    case 'work_location_id':
      return refs.workLocationIds
    case 'group':
      return refs.groupIds
    case 'manager_id':
      return refs.employeeIds
  }
}

const referenceError = (
  field: RuleField,
  value: ConditionValue,
  refs: DraftReferences,
): string | null => {
  if (!isIdField(field) || typeof value !== 'string') return null

  return idsOf(field, refs).has(value)
    ? null
    : `${field}: no ${NOUNS[field]} with id ${value} in this company`
}

const groupErrors = (groups: readonly ConditionGroup[], refs: DraftReferences): FieldError[] => {
  const catalogue = validateGroups([...groups]).map((message) => ({
    path: GROUPS_PATH,
    message,
  }))
  const references = groups.flatMap((group, groupIndex) =>
    group.conditions.flatMap((condition, conditionIndex) =>
      condition.values.flatMap((value) => {
        const message = referenceError(condition.field, value, refs)

        return message === null ? [] : [{ path: groupPath(groupIndex, conditionIndex), message }]
      }),
    ),
  )

  return [...catalogue, ...references]
}

// The policies a rule gives are inputs of the same weight as its groups: every problem with them is
// reported next to the group problems, so HR fixes one draft instead of one error per save.
const policyErrors = (policyIds: readonly string[], refs: DraftReferences): FieldError[] => {
  if (policyIds.length === 0)
    return [{ path: POLICIES_PATH, message: 'a rule needs at least one policy' }]

  const seen = new Set<string>()
  const errors: FieldError[] = []

  for (const policyId of policyIds) {
    if (seen.has(policyId)) {
      errors.push({ path: POLICIES_PATH, message: `policy ${policyId} is listed twice` })
      continue
    }
    seen.add(policyId)

    const policy = refs.policies.get(policyId)
    if (policy === undefined) {
      errors.push({ path: POLICIES_PATH, message: `no policy with id ${policyId} in this company` })
    } else if (policy.archived) {
      errors.push({ path: POLICIES_PATH, message: `policy ${policyId} is archived` })
    }
  }

  return errors
}

const crowdedCategoryOf = (
  policyIds: readonly string[],
  refs: DraftReferences,
): { categoryId: string; policyIds: string[] } | null => {
  const byCategory = new Map<string, string[]>()

  for (const policyId of policyIds) {
    const policy = refs.policies.get(policyId)
    if (policy === undefined) continue
    if (refs.categories.get(policy.categoryId)?.cardinality !== 'one') continue

    const listed = byCategory.get(policy.categoryId) ?? []
    listed.push(policyId)
    byCategory.set(policy.categoryId, listed)
  }

  const [crowded] = [...byCategory].filter(([, listed]) => listed.length > 1)

  return crowded === undefined ? null : { categoryId: crowded[0], policyIds: crowded[1] }
}

export const validateRuleDraft = (draft: RuleDraft, refs: DraftReferences): DraftProblem | null => {
  const errors = [...groupErrors(groupsOf(draft), refs), ...policyErrors(draft.policyIds, refs)]

  if (errors.length > 0) {
    return { code: 'invalid_rule', detail: 'the rule is not valid', errors }
  }

  const crowded = crowdedCategoryOf(draft.policyIds, refs)

  return crowded === null
    ? null
    : {
        code: 'two_policies_one_category',
        detail: 'a rule can give only one policy of a category that holds one policy',
        errors: [
          {
            path: POLICIES_PATH,
            message: `policies ${crowded.policyIds.join(', ')} are in category ${crowded.categoryId}, which holds one policy`,
          },
        ],
      }
}

const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

// Only called on a draft that passed validation, so every policy is present.
const categoryOf = (policyId: string, refs: DraftReferences): string => {
  const policy = refs.policies.get(policyId)
  if (policy === undefined) throw new RangeError(`no policy with id ${policyId}`)

  return policy.categoryId
}

/** The validated draft as the resolver sees it: sorted policies with their categories, no gaps. */
export const toDraftVersion = (draft: RuleDraft, refs: DraftReferences): DraftVersion => ({
  validFrom: draft.validFrom,
  validTo: draft.validTo ?? null,
  priority: draft.priority ?? null,
  policies: draft.policyIds
    .toSorted(compareStrings)
    .map((policyId) => ({ policyId, categoryId: categoryOf(policyId, refs) })),
  groups: groupsOf(draft),
})
