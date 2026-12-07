import { describe, expect, it } from 'vitest'
import type { RuleDraft } from '@foresight/contracts'
import { toDraftVersion, validateRuleDraft } from '../../src/define/rule-validate.js'
import type { DraftReferences } from '../../src/define/rule-validate.js'

const GROUPS_PATH = 'body.draft.groups'
const POLICIES_PATH = 'body.draft.policyIds'

const refs = (o: Partial<DraftReferences> = {}): DraftReferences => ({
  departmentIds: new Set(['dep-eng']),
  workLocationIds: new Set(['loc-hq']),
  groupIds: new Set(['grp-oncall']),
  employeeIds: new Set(['emp-1']),
  policies: new Map([
    ['p-holiday', { categoryId: 'cat-holiday', archived: false }],
    ['p-sick', { categoryId: 'cat-holiday', archived: false }],
    ['p-vacation', { categoryId: 'cat-vacation', archived: false }],
    ['p-benefit', { categoryId: 'cat-benefits', archived: false }],
    ['p-benefit-2', { categoryId: 'cat-benefits', archived: false }],
    ['p-legacy', { categoryId: 'cat-vacation', archived: true }],
  ]),
  categories: new Map([
    ['cat-holiday', { cardinality: 'one' as const }],
    ['cat-vacation', { cardinality: 'one' as const }],
    ['cat-benefits', { cardinality: 'many' as const }],
  ]),
  ...o,
})

const draft = (o: Partial<RuleDraft> = {}): RuleDraft => ({
  name: 'US holiday',
  policyIds: ['p-holiday'],
  validFrom: '2026-01-01',
  groups: [{ kind: 'include', conditions: [{ field: 'country', operator: 'is', values: ['US'] }] }],
  ...o,
})

const messagesOf = (problem: ReturnType<typeof validateRuleDraft>): string[] =>
  (problem?.errors ?? []).map((error) => error.message)

describe('validateRuleDraft', () => {
  it('accepts a valid draft', () => {
    expect(validateRuleDraft(draft(), refs())).toBeNull()
  })

  it('refuses an operator the field does not allow', () => {
    const problem = validateRuleDraft(
      draft({
        groups: [
          { kind: 'include', conditions: [{ field: 'country', operator: 'gte', values: ['US'] }] },
        ],
      }),
      refs(),
    )

    expect(problem?.code).toBe('invalid_rule')
    expect(messagesOf(problem)).toEqual(['group 0: country: operator gte is not allowed'])
    expect(problem?.errors).toEqual([
      { path: GROUPS_PATH, message: 'group 0: country: operator gte is not allowed' },
    ])
  })

  it.each([
    [
      'department_id',
      'dep-sales',
      'department_id: no department with id dep-sales in this company',
    ],
    [
      'work_location_id',
      'loc-elsewhere',
      'work_location_id: no work location with id loc-elsewhere in this company',
    ],
    ['group', 'grp-ghost', 'group: no group with id grp-ghost in this company'],
    ['manager_id', 'emp-ghost', 'manager_id: no employee with id emp-ghost in this company'],
  ])('refuses a %s value that is not in this company', (field, value, message) => {
    const problem = validateRuleDraft(
      draft({
        groups: [{ kind: 'include', conditions: [{ field, operator: 'is', values: [value] }] }],
      }),
      refs(),
    )

    expect(problem?.code).toBe('invalid_rule')
    expect(problem?.errors).toEqual([{ path: `${GROUPS_PATH}.0.conditions.0.values`, message }])
  })

  it('refuses an exclude group with no conditions', () => {
    const problem = validateRuleDraft(
      draft({
        groups: [
          { kind: 'include', conditions: [{ field: 'country', operator: 'is', values: ['US'] }] },
          { kind: 'exclude', conditions: [] },
        ],
      }),
      refs(),
    )

    expect(problem?.code).toBe('invalid_rule')
    expect(messagesOf(problem)).toEqual(['group 1: an exclude group needs at least one condition'])
  })

  it('refuses a rule with no policy at all', () => {
    const problem = validateRuleDraft(draft({ policyIds: [] }), refs())

    expect(problem?.code).toBe('invalid_rule')
    expect(problem?.errors).toEqual([
      { path: POLICIES_PATH, message: 'a rule needs at least one policy' },
    ])
  })

  it('refuses a policy that is not in this company', () => {
    const problem = validateRuleDraft(draft({ policyIds: ['p-missing'] }), refs())

    expect(problem?.code).toBe('invalid_rule')
    expect(problem?.errors).toEqual([
      { path: POLICIES_PATH, message: 'no policy with id p-missing in this company' },
    ])
  })

  it('refuses an archived policy', () => {
    const problem = validateRuleDraft(draft({ policyIds: ['p-legacy'] }), refs())

    expect(problem?.code).toBe('invalid_rule')
    expect(problem?.errors).toEqual([
      { path: POLICIES_PATH, message: 'policy p-legacy is archived' },
    ])
  })

  it('refuses a policy listed twice', () => {
    const problem = validateRuleDraft(draft({ policyIds: ['p-holiday', 'p-holiday'] }), refs())

    expect(problem?.code).toBe('invalid_rule')
    expect(problem?.errors).toEqual([
      { path: POLICIES_PATH, message: 'policy p-holiday is listed twice' },
    ])
  })

  it('collects every problem of a draft in one result', () => {
    const problem = validateRuleDraft(
      draft({
        policyIds: ['p-holiday', 'p-missing', 'p-legacy'],
        groups: [
          { kind: 'include', conditions: [{ field: 'country', operator: 'gte', values: ['US'] }] },
          { kind: 'exclude', conditions: [] },
        ],
      }),
      refs(),
    )

    expect(problem?.code).toBe('invalid_rule')
    expect(messagesOf(problem)).toEqual([
      'group 0: country: operator gte is not allowed',
      'group 1: an exclude group needs at least one condition',
      'no policy with id p-missing in this company',
      'policy p-legacy is archived',
    ])
  })

  it('refuses two policies of a category that holds one policy', () => {
    const problem = validateRuleDraft(draft({ policyIds: ['p-holiday', 'p-sick'] }), refs())

    expect(problem).toEqual({
      code: 'two_policies_one_category',
      detail: 'a rule can give only one policy of a category that holds one policy',
      errors: [
        {
          path: POLICIES_PATH,
          message: 'policies p-holiday, p-sick are in category cat-holiday, which holds one policy',
        },
      ],
    })
  })

  it('accepts two policies of a category that holds many', () => {
    expect(validateRuleDraft(draft({ policyIds: ['p-benefit', 'p-benefit-2'] }), refs())).toBeNull()
  })
})

describe('toDraftVersion', () => {
  it('sorts the policies, names their categories and fills the empty fields', () => {
    const result = toDraftVersion(
      draft({ policyIds: ['p-vacation', 'p-benefit', 'p-holiday'] }),
      refs(),
    )

    expect(result).toEqual({
      validFrom: '2026-01-01',
      validTo: null,
      priority: null,
      policies: [
        { policyId: 'p-benefit', categoryId: 'cat-benefits' },
        { policyId: 'p-holiday', categoryId: 'cat-holiday' },
        { policyId: 'p-vacation', categoryId: 'cat-vacation' },
      ],
      groups: [
        { kind: 'include', conditions: [{ field: 'country', operator: 'is', values: ['US'] }] },
      ],
    })
  })

  it('keeps the range and priority the draft sent', () => {
    const result = toDraftVersion(draft({ validTo: '2026-06-01', priority: 3 }), refs())

    expect(result).toMatchObject({ validTo: '2026-06-01', priority: 3 })
  })
})
