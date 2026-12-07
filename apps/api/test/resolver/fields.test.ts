import { describe, expect, it } from 'vitest'
import { FIELD_CATALOGUE, validateCondition, validateGroups } from '../../src/resolver/fields.js'
import type { Condition, RuleField } from '../../src/resolver/types.js'
import { cond, exclude, include } from '../helpers/resolver-builders.js'

describe('validateCondition', () => {
  const valid: Array<[RuleField, Condition]> = [
    ['employment_type', cond('employment_type', 'is', 'full_time')],
    ['pay_type', cond('pay_type', 'is_not', 'hourly')],
    ['country', cond('country', 'any_of', 'US', 'GB')],
    ['state', cond('state', 'none_of', 'NY', 'TX')],
    ['department_id', cond('department_id', 'is', 'dep-eng')],
    ['work_location_id', cond('work_location_id', 'any_of', 'loc-1')],
    ['position_type', cond('position_type', 'is', 'ic')],
    ['position_level', cond('position_level', 'gte', 30)],
    ['work_mode', cond('work_mode', 'is', 'remote')],
    ['manager_id', cond('manager_id', 'none_of', 'mgr-1')],
    ['manages_anyone', cond('manages_anyone', 'is', true)],
    ['tenure_months', cond('tenure_months', 'lt', 12)],
    ['hire_date', cond('hire_date', 'on_or_after', '2024-01-31')],
    ['group', cond('group', 'is', 'g1')],
  ]

  it.each(valid)('accepts a legal %s condition', (field, condition) => {
    expect(condition.field).toBe(field)
    expect(validateCondition(condition)).toBeNull()
  })

  const illegalOperator: Array<{ label: string; condition: Condition }> = [
    {
      label: 'tenure_months is (the field only allows gte and lt)',
      condition: cond('tenure_months', 'is', 12),
    },
    {
      label: 'hire_date gte (the field only allows before and on_or_after)',
      condition: cond('hire_date', 'gte', '2024-01-31'),
    },
    {
      label: 'manages_anyone any_of (the field only allows is and is_not)',
      condition: cond('manages_anyone', 'any_of', true),
    },
    {
      label: 'country gte (a string field has no ordering operators)',
      condition: cond('country', 'gte', 'US'),
    },
  ]

  it.each(illegalOperator)('rejects $label', ({ condition }) => {
    expect(typeof validateCondition(condition)).toBe('string')
  })

  const wrongArity: Array<{ label: string; condition: Condition }> = [
    { label: 'is with zero values', condition: cond('country', 'is') },
    { label: 'is with two values', condition: cond('country', 'is', 'US', 'CA') },
    { label: 'gte with two values', condition: cond('position_level', 'gte', 30, 40) },
    { label: 'any_of with zero values', condition: cond('country', 'any_of') },
  ]

  it.each(wrongArity)('rejects $label', ({ condition }) => {
    expect(typeof validateCondition(condition)).toBe('string')
  })

  const wrongValueType: Array<{ label: string; condition: Condition }> = [
    {
      label: "position_level is 'L60' (a string, not a number)",
      condition: cond('position_level', 'is', 'L60'),
    },
    {
      label: 'tenure_months gte -1 (tenure cannot be negative)',
      condition: cond('tenure_months', 'gte', -1),
    },
    {
      label: 'tenure_months gte 1.5 (tenure is whole months)',
      condition: cond('tenure_months', 'gte', 1.5),
    },
    {
      label: 'tenure_months gte 1201 (more than 100 years, exploratory #1)',
      condition: cond('tenure_months', 'gte', 1201),
    },
    {
      label: 'tenure_months gte 30000 (reaches before year 1, exploratory #1)',
      condition: cond('tenure_months', 'gte', 30000),
    },
    {
      label: "manages_anyone is 'yes' (a string, not a boolean)",
      condition: cond('manages_anyone', 'is', 'yes'),
    },
    {
      label: "hire_date before '2024-02-30' (not a calendar date)",
      condition: cond('hire_date', 'before', '2024-02-30'),
    },
    {
      label: "employment_type is 'freelance' (not one of the allowed values)",
      condition: cond('employment_type', 'is', 'freelance'),
    },
    {
      label: "pay_type any_of ['salaried', 'weekly'] (weekly is not allowed)",
      condition: cond('pay_type', 'any_of', 'salaried', 'weekly'),
    },
  ]

  it.each(wrongValueType)('rejects $label', ({ condition }) => {
    expect(typeof validateCondition(condition)).toBe('string')
  })
})

describe('validateGroups', () => {
  it('rejects a rule with no groups at all', () => {
    expect(validateGroups([]).length).toBeGreaterThan(0)
  })

  it('rejects a rule with only exclude groups', () => {
    const errors = validateGroups([exclude(cond('country', 'is', 'US'))])
    expect(errors.length).toBeGreaterThan(0)
  })

  it('accepts an include group with zero conditions (it matches everyone)', () => {
    expect(validateGroups([include()])).toEqual([])
  })

  it('rejects an exclude group with zero conditions', () => {
    const errors = validateGroups([include(cond('country', 'is', 'US')), exclude()])
    expect(errors.length).toBeGreaterThan(0)
  })

  it('reports a bad condition inside an include group', () => {
    const errors = validateGroups([include(cond('country', 'gte', 'US'))])
    expect(errors.length).toBeGreaterThan(0)
  })

  it('accepts a valid mixed set of include and exclude groups', () => {
    const groups = [
      include(cond('country', 'is', 'US'), cond('state', 'is', 'CA')),
      exclude(cond('tenure_months', 'lt', 3)),
    ]
    expect(validateGroups(groups)).toEqual([])
  })
})

describe('FIELD_CATALOGUE', () => {
  const RULE_FIELDS: RuleField[] = [
    'employment_type',
    'pay_type',
    'country',
    'state',
    'department_id',
    'work_location_id',
    'position_type',
    'position_level',
    'work_mode',
    'manager_id',
    'manages_anyone',
    'tenure_months',
    'hire_date',
    'group',
  ]

  it('lists exactly the 14 rule fields', () => {
    expect(Object.keys(FIELD_CATALOGUE).toSorted()).toEqual(RULE_FIELDS.toSorted())
  })

  it('allows only gte and lt on tenure_months', () => {
    expect([...FIELD_CATALOGUE.tenure_months.operators]).toEqual(['gte', 'lt'])
  })
})
