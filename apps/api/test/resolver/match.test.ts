import { describe, expect, it } from 'vitest'
import { checkCondition, matchRule } from '../../src/resolver/match.js'
import type {
  Condition,
  ConditionGroup,
  ConditionValue,
  EmployeeSnapshot,
  ResolveInput,
} from '../../src/resolver/types.js'
import { cond, derived, employee, exclude, include } from '../helpers/resolver-builders.js'

// One row shape for every operator/field-type combination: given this condition, employee and
// derived data, checkCondition reports this actual value and this passed flag.
type Row = {
  name: string
  condition: Condition
  employee?: Partial<EmployeeSnapshot>
  derived?: Partial<ResolveInput['derived']>
  actual: ConditionValue | ConditionValue[] | null
  passed: boolean
}

const check = (row: Row): { actual: ConditionValue | ConditionValue[] | null; passed: boolean } =>
  checkCondition(row.condition, employee(row.employee), derived(row.derived))

const itChecks = (rows: Row[]): void => {
  it.each(rows)('$name', (row) => {
    expect(check(row)).toEqual({ actual: row.actual, passed: row.passed })
  })
}

describe('checkCondition: enum fields', () => {
  const rows: Row[] = [
    {
      name: 'is passes when employment_type equals the value',
      condition: cond('employment_type', 'is', 'full_time'),
      actual: 'full_time',
      passed: true,
    },
    {
      name: 'is fails when employment_type differs',
      condition: cond('employment_type', 'is', 'contractor'),
      actual: 'full_time',
      passed: false,
    },
    {
      name: 'is_not passes when employment_type differs',
      condition: cond('employment_type', 'is_not', 'contractor'),
      actual: 'full_time',
      passed: true,
    },
    {
      name: 'is_not fails when employment_type equals',
      condition: cond('employment_type', 'is_not', 'full_time'),
      actual: 'full_time',
      passed: false,
    },
    {
      name: 'any_of passes when employment_type is in the list',
      condition: cond('employment_type', 'any_of', 'contractor', 'full_time'),
      actual: 'full_time',
      passed: true,
    },
    {
      name: 'any_of fails when employment_type is not in the list',
      condition: cond('employment_type', 'any_of', 'contractor', 'intern'),
      actual: 'full_time',
      passed: false,
    },
    {
      name: 'none_of passes when employment_type is not in the list',
      condition: cond('employment_type', 'none_of', 'contractor', 'intern'),
      actual: 'full_time',
      passed: true,
    },
    {
      name: 'none_of fails when employment_type is in the list',
      condition: cond('employment_type', 'none_of', 'full_time', 'intern'),
      actual: 'full_time',
      passed: false,
    },
    {
      name: 'is passes for pay_type',
      condition: cond('pay_type', 'is', 'salaried'),
      actual: 'salaried',
      passed: true,
    },
    {
      name: 'any_of fails for pay_type',
      condition: cond('pay_type', 'any_of', 'hourly'),
      actual: 'salaried',
      passed: false,
    },
    {
      name: 'is_not passes for position_type',
      condition: cond('position_type', 'is_not', 'manager'),
      actual: 'ic',
      passed: true,
    },
    {
      name: 'is fails for position_type',
      condition: cond('position_type', 'is', 'manager'),
      actual: 'ic',
      passed: false,
    },
    {
      name: 'is passes for work_mode',
      condition: cond('work_mode', 'is', 'office'),
      actual: 'office',
      passed: true,
    },
    {
      name: 'none_of fails for work_mode',
      condition: cond('work_mode', 'none_of', 'office', 'hybrid'),
      actual: 'office',
      passed: false,
    },
  ]

  itChecks(rows)
})

describe('checkCondition: string fields', () => {
  const rows: Row[] = [
    {
      name: 'is passes when country equals the value',
      condition: cond('country', 'is', 'US'),
      actual: 'US',
      passed: true,
    },
    {
      name: 'is fails when country differs',
      condition: cond('country', 'is', 'GB'),
      actual: 'US',
      passed: false,
    },
    {
      name: 'is_not passes when country differs',
      condition: cond('country', 'is_not', 'GB'),
      actual: 'US',
      passed: true,
    },
    {
      name: 'is_not fails when country equals',
      condition: cond('country', 'is_not', 'US'),
      actual: 'US',
      passed: false,
    },
    {
      name: 'any_of passes when country is in the list',
      condition: cond('country', 'any_of', 'GB', 'US'),
      actual: 'US',
      passed: true,
    },
    {
      name: 'any_of fails when country is not in the list',
      condition: cond('country', 'any_of', 'GB', 'DE'),
      actual: 'US',
      passed: false,
    },
    {
      name: 'none_of passes when country is not in the list',
      condition: cond('country', 'none_of', 'GB', 'DE'),
      actual: 'US',
      passed: true,
    },
    {
      name: 'none_of fails when country is in the list',
      condition: cond('country', 'none_of', 'US', 'DE'),
      actual: 'US',
      passed: false,
    },
    {
      name: 'is passes for state',
      condition: cond('state', 'is', 'CA'),
      actual: 'CA',
      passed: true,
    },
    {
      name: 'is fails for a different state',
      condition: cond('state', 'is', 'NY'),
      actual: 'CA',
      passed: false,
    },
    {
      name: 'is fails when the employee has no state',
      condition: cond('state', 'is', 'CA'),
      employee: { state: null },
      actual: null,
      passed: false,
    },
    {
      name: 'is_not passes when the employee has no state',
      condition: cond('state', 'is_not', 'CA'),
      employee: { state: null },
      actual: null,
      passed: true,
    },
    {
      name: 'any_of fails when the employee has no state',
      condition: cond('state', 'any_of', 'CA', 'NY'),
      employee: { state: null },
      actual: null,
      passed: false,
    },
    {
      name: 'none_of passes when the employee has no state',
      condition: cond('state', 'none_of', 'CA', 'NY'),
      employee: { state: null },
      actual: null,
      passed: true,
    },
  ]

  itChecks(rows)
})

describe('checkCondition: id fields', () => {
  const rows: Row[] = [
    {
      name: 'is passes when department_id equals the value',
      condition: cond('department_id', 'is', 'dep-eng'),
      actual: 'dep-eng',
      passed: true,
    },
    {
      name: 'is fails when department_id differs',
      condition: cond('department_id', 'is', 'dep-sales'),
      actual: 'dep-eng',
      passed: false,
    },
    {
      name: 'is_not fails when department_id equals',
      condition: cond('department_id', 'is_not', 'dep-eng'),
      actual: 'dep-eng',
      passed: false,
    },
    {
      name: 'any_of passes when department_id is in the list',
      condition: cond('department_id', 'any_of', 'dep-sales', 'dep-eng'),
      actual: 'dep-eng',
      passed: true,
    },
    {
      name: 'none_of passes when department_id is not in the list',
      condition: cond('department_id', 'none_of', 'dep-sales'),
      actual: 'dep-eng',
      passed: true,
    },
    {
      name: 'is passes for work_location_id',
      condition: cond('work_location_id', 'is', 'loc-sf'),
      employee: { workLocationId: 'loc-sf' },
      actual: 'loc-sf',
      passed: true,
    },
    {
      name: 'is fails when the employee has no work_location_id',
      condition: cond('work_location_id', 'is', 'loc-sf'),
      actual: null,
      passed: false,
    },
    {
      name: 'is passes for manager_id',
      condition: cond('manager_id', 'is', 'mgr-1'),
      employee: { managerId: 'mgr-1' },
      actual: 'mgr-1',
      passed: true,
    },
    {
      name: 'is_not passes for a different manager_id',
      condition: cond('manager_id', 'is_not', 'mgr-2'),
      employee: { managerId: 'mgr-1' },
      actual: 'mgr-1',
      passed: true,
    },
    {
      name: 'is fails when the employee has no manager',
      condition: cond('manager_id', 'is', 'mgr-1'),
      actual: null,
      passed: false,
    },
    {
      name: 'any_of fails when the employee has no manager',
      condition: cond('manager_id', 'any_of', 'mgr-1', 'mgr-2'),
      actual: null,
      passed: false,
    },
    {
      name: 'is_not passes when the employee has no manager',
      condition: cond('manager_id', 'is_not', 'mgr-1'),
      actual: null,
      passed: true,
    },
    {
      name: 'none_of passes when the employee has no manager',
      condition: cond('manager_id', 'none_of', 'mgr-1', 'mgr-2'),
      actual: null,
      passed: true,
    },
  ]

  itChecks(rows)
})

describe('checkCondition: number fields', () => {
  const rows: Row[] = [
    {
      name: 'is passes when position_level equals the value',
      condition: cond('position_level', 'is', 30),
      actual: 30,
      passed: true,
    },
    {
      name: 'is fails when position_level differs',
      condition: cond('position_level', 'is', 40),
      actual: 30,
      passed: false,
    },
    {
      name: 'is_not passes when position_level differs',
      condition: cond('position_level', 'is_not', 40),
      actual: 30,
      passed: true,
    },
    {
      name: 'is_not fails when position_level equals',
      condition: cond('position_level', 'is_not', 30),
      actual: 30,
      passed: false,
    },
    {
      name: 'any_of passes when position_level is in the list',
      condition: cond('position_level', 'any_of', 20, 30),
      actual: 30,
      passed: true,
    },
    {
      name: 'none_of fails when position_level is in the list',
      condition: cond('position_level', 'none_of', 20, 30),
      actual: 30,
      passed: false,
    },
    {
      name: 'gte passes on the boundary (30 gte 30)',
      condition: cond('position_level', 'gte', 30),
      actual: 30,
      passed: true,
    },
    {
      name: 'gte fails just below the boundary',
      condition: cond('position_level', 'gte', 31),
      actual: 30,
      passed: false,
    },
    {
      name: 'lt fails on the boundary (30 lt 30)',
      condition: cond('position_level', 'lt', 30),
      actual: 30,
      passed: false,
    },
    {
      name: 'lt passes just above the boundary',
      condition: cond('position_level', 'lt', 31),
      actual: 30,
      passed: true,
    },
    {
      name: 'gte passes when derived tenure_months is 12',
      condition: cond('tenure_months', 'gte', 12),
      derived: { tenureMonths: 12 },
      actual: 12,
      passed: true,
    },
    {
      name: 'gte fails when derived tenure_months is 11',
      condition: cond('tenure_months', 'gte', 12),
      derived: { tenureMonths: 11 },
      actual: 11,
      passed: false,
    },
    {
      name: 'lt fails on the tenure boundary',
      condition: cond('tenure_months', 'lt', 12),
      derived: { tenureMonths: 12 },
      actual: 12,
      passed: false,
    },
    {
      name: 'lt passes just inside the tenure boundary',
      condition: cond('tenure_months', 'lt', 12),
      derived: { tenureMonths: 11 },
      actual: 11,
      passed: true,
    },
  ]

  itChecks(rows)
})

describe('checkCondition: boolean field', () => {
  const rows: Row[] = [
    {
      name: 'is passes when the employee manages someone',
      condition: cond('manages_anyone', 'is', true),
      derived: { managesAnyone: true },
      actual: true,
      passed: true,
    },
    {
      name: 'is fails when the employee manages nobody',
      condition: cond('manages_anyone', 'is', true),
      actual: false,
      passed: false,
    },
    {
      name: 'is passes when the employee manages nobody and is compared to false',
      condition: cond('manages_anyone', 'is', false),
      actual: false,
      passed: true,
    },
    {
      name: 'is_not passes when the employee manages nobody',
      condition: cond('manages_anyone', 'is_not', true),
      actual: false,
      passed: true,
    },
    {
      name: 'is_not fails when the employee manages someone',
      condition: cond('manages_anyone', 'is_not', true),
      derived: { managesAnyone: true },
      actual: true,
      passed: false,
    },
    {
      name: 'is_not passes when the employee manages someone and is compared to false',
      condition: cond('manages_anyone', 'is_not', false),
      derived: { managesAnyone: true },
      actual: true,
      passed: true,
    },
  ]

  itChecks(rows)
})

describe('checkCondition: date field', () => {
  const rows: Row[] = [
    {
      name: 'before passes for a hire date before the value',
      condition: cond('hire_date', 'before', '2024-02-01'),
      employee: { hireDate: '2024-01-31' },
      actual: '2024-01-31',
      passed: true,
    },
    {
      name: 'before fails on the boundary (hired on the value)',
      condition: cond('hire_date', 'before', '2024-01-31'),
      employee: { hireDate: '2024-01-31' },
      actual: '2024-01-31',
      passed: false,
    },
    {
      name: 'on_or_after passes on the boundary (hired on the value)',
      condition: cond('hire_date', 'on_or_after', '2024-01-31'),
      employee: { hireDate: '2024-01-31' },
      actual: '2024-01-31',
      passed: true,
    },
    {
      name: 'on_or_after fails for a hire date before the value',
      condition: cond('hire_date', 'on_or_after', '2024-02-01'),
      employee: { hireDate: '2024-01-31' },
      actual: '2024-01-31',
      passed: false,
    },
  ]

  itChecks(rows)
})

describe('checkCondition: group field', () => {
  const rows: Row[] = [
    {
      name: 'is passes when the group is one of the derived groups',
      condition: cond('group', 'is', 'g1'),
      derived: { groupIds: ['g1', 'g2'] },
      actual: ['g1', 'g2'],
      passed: true,
    },
    {
      name: 'is fails when the group is not a derived group',
      condition: cond('group', 'is', 'g3'),
      derived: { groupIds: ['g1', 'g2'] },
      actual: ['g1', 'g2'],
      passed: false,
    },
    {
      name: 'any_of passes when any value is a derived group',
      condition: cond('group', 'any_of', 'g3', 'g2'),
      derived: { groupIds: ['g1', 'g2'] },
      actual: ['g1', 'g2'],
      passed: true,
    },
    {
      name: 'any_of fails when no value is a derived group',
      condition: cond('group', 'any_of', 'g3', 'g4'),
      derived: { groupIds: ['g1', 'g2'] },
      actual: ['g1', 'g2'],
      passed: false,
    },
    {
      name: 'is_not passes when the group is not a derived group',
      condition: cond('group', 'is_not', 'g3'),
      derived: { groupIds: ['g1', 'g2'] },
      actual: ['g1', 'g2'],
      passed: true,
    },
    {
      name: 'is_not fails when the group is a derived group',
      condition: cond('group', 'is_not', 'g1'),
      derived: { groupIds: ['g1', 'g2'] },
      actual: ['g1', 'g2'],
      passed: false,
    },
    {
      name: 'none_of passes when no value is a derived group',
      condition: cond('group', 'none_of', 'g3', 'g4'),
      derived: { groupIds: ['g1', 'g2'] },
      actual: ['g1', 'g2'],
      passed: true,
    },
    {
      name: 'none_of fails when any value is a derived group',
      condition: cond('group', 'none_of', 'g1', 'g3'),
      derived: { groupIds: ['g1', 'g2'] },
      actual: ['g1', 'g2'],
      passed: false,
    },
  ]

  itChecks(rows)

  it('reports the derived groups sorted and leaves the input array untouched', () => {
    const input = derived({ groupIds: ['g2', 'g1'] })

    const result = checkCondition(cond('group', 'is', 'g1'), employee(), input)

    expect(result).toEqual({ actual: ['g1', 'g2'], passed: true })
    expect(input.groupIds).toEqual(['g2', 'g1'])
  })
})

describe('checkCondition: malformed conditions', () => {
  it('does not pass an operator the field catalogue forbids (country gte US)', () => {
    expect(checkCondition(cond('country', 'gte', 'US'), employee(), derived()).passed).toBe(false)
  })

  it('does not pass gte with a non-number value (position_level gte "30")', () => {
    expect(checkCondition(cond('position_level', 'gte', '30'), employee(), derived()).passed).toBe(
      false,
    )
  })
})

const outcome = (
  groups: ConditionGroup[],
  e: EmployeeSnapshot = employee(),
  d: ResolveInput['derived'] = derived(),
): { matched: boolean; specificity: number } => {
  const { matched, specificity } = matchRule({ groups }, e, d)
  return { matched, specificity }
}

describe('matchRule', () => {
  it('matches a rule whose only include group has no conditions, at specificity 0', () => {
    expect(outcome([include()])).toEqual({ matched: true, specificity: 0 })
  })

  it('matches when every condition of the include group passes, with specificity = condition count', () => {
    const groups = [include(cond('country', 'is', 'US'), cond('state', 'is', 'CA'))]
    expect(outcome(groups)).toEqual({ matched: true, specificity: 2 })
  })

  it('does not match when one condition of the include group fails', () => {
    const groups = [
      include(
        cond('country', 'is', 'US'),
        cond('state', 'is', 'NY'),
        cond('pay_type', 'is', 'salaried'),
      ),
    ]
    expect(outcome(groups)).toEqual({ matched: false, specificity: 0 })
  })

  it('takes the specificity of the largest matching include group when a bigger group fails', () => {
    const groups = [
      include(
        cond('country', 'is', 'US'),
        cond('state', 'is', 'CA'),
        cond('employment_type', 'is', 'contractor'),
      ),
      include(cond('pay_type', 'is', 'salaried')),
    ]
    expect(outcome(groups)).toEqual({ matched: true, specificity: 1 })
  })

  it('takes the largest matching include group when both match', () => {
    const groups = [
      include(
        cond('country', 'is', 'US'),
        cond('state', 'is', 'CA'),
        cond('pay_type', 'is', 'salaried'),
      ),
      include(cond('employment_type', 'is', 'full_time')),
    ]
    expect(outcome(groups)).toEqual({ matched: true, specificity: 3 })
  })

  it('stops the rule when an exclude group matches', () => {
    const groups = [include(cond('country', 'is', 'US')), exclude(cond('state', 'is', 'CA'))]
    expect(outcome(groups)).toEqual({ matched: false, specificity: 0 })
  })

  it('keeps the rule when one condition of the exclude group fails', () => {
    const groups = [include(cond('country', 'is', 'US')), exclude(cond('state', 'is', 'NY'))]
    expect(outcome(groups)).toEqual({ matched: true, specificity: 1 })
  })

  it('never counts exclude conditions in specificity', () => {
    const groups = [
      include(cond('country', 'is', 'US')),
      exclude(cond('state', 'is', 'CA'), cond('department_id', 'is', 'dep-sales')),
    ]
    expect(outcome(groups)).toEqual({ matched: true, specificity: 1 })
  })

  it('does not match a rule with no include groups', () => {
    const groups = [exclude(cond('country', 'is', 'GB'))]
    expect(outcome(groups)).toEqual({ matched: false, specificity: 0 })
  })

  it('reports specificity 0 for a non-matching rule', () => {
    const groups = [include(cond('country', 'is', 'GB'))]
    expect(outcome(groups)).toEqual({ matched: false, specificity: 0 })
  })

  it('lists every condition of every group in order with the group and its verdict', () => {
    const groups = [
      include(cond('country', 'is', 'US'), cond('state', 'is', 'CA')),
      exclude(cond('tenure_months', 'gte', 3)),
    ]

    const result = matchRule({ groups }, employee(), derived({ tenureMonths: 1 }))

    expect(result).toEqual({
      matched: true,
      specificity: 2,
      checks: [
        {
          groupIndex: 0,
          groupKind: 'include',
          field: 'country',
          operator: 'is',
          values: ['US'],
          actual: 'US',
          passed: true,
        },
        {
          groupIndex: 0,
          groupKind: 'include',
          field: 'state',
          operator: 'is',
          values: ['CA'],
          actual: 'CA',
          passed: true,
        },
        {
          groupIndex: 1,
          groupKind: 'exclude',
          field: 'tenure_months',
          operator: 'gte',
          values: [3],
          actual: 1,
          passed: false,
        },
      ],
    })
  })
})
