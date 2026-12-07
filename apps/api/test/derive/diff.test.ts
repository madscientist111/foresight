import { describe, expect, it } from 'vitest'
import { diffTimelines } from '../../src/derive/diff.js'
import {
  companyContext,
  cond,
  gives,
  include,
  rule,
  timeline,
  version,
} from '../helpers/resolver-builders.js'

// One "pay cycle" category: a rule that only matches California, a default for everyone else. The
// diff tests then read as "the employee was in Texas, now they are in California".
const payContext = () =>
  companyContext({
    categories: [{ id: 'pay', key: 'pay', cardinality: 'one' }],
    defaults: [{ categoryId: 'pay', policyId: 'monthly', validFrom: '2020-01-01', validTo: null }],
    ruleVersions: [
      rule({
        ruleId: 'r-ca',
        groups: [include(cond('state', 'is', 'CA'))],
        policies: gives('pay', 'semi-monthly'),
      }),
    ],
  })

const texasFrom = (validTo: string | null = null) =>
  version({ versionId: 'v-tx', validFrom: '2026-01-01', validTo, state: 'TX' })

const californiaFrom = (validFrom: string, validTo: string | null = null) =>
  version({ versionId: 'v-ca', validFrom, validTo, state: 'CA' })

describe('diffTimelines', () => {
  it('reports nothing for two identical timelines', () => {
    const ctx = payContext()
    const oldTl = timeline({ versions: [texasFrom()] })
    const newTl = timeline({ versions: [texasFrom()] })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([])
  })

  it('reports the pay cycle change on the day the employee moves to California', () => {
    const ctx = payContext()
    const oldTl = timeline({ versions: [texasFrom()] })
    const newTl = timeline({
      versions: [texasFrom('2026-07-01'), californiaFrom('2026-07-01')],
    })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([
      {
        categoryId: 'pay',
        date: '2026-07-01',
        fromPolicyIds: ['monthly'],
        toPolicyIds: ['semi-monthly'],
      },
    ])
  })

  it('reports a difference that already exists on from on from itself', () => {
    const ctx = payContext()
    const oldTl = timeline({ versions: [texasFrom()] })
    const newTl = timeline({ versions: [californiaFrom('2026-01-01')] })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([
      {
        categoryId: 'pay',
        date: '2026-01-01',
        fromPolicyIds: ['monthly'],
        toPolicyIds: ['semi-monthly'],
      },
    ])
  })

  it('reports a difference that ends and later starts again twice', () => {
    const ctx = payContext()
    const oldTl = timeline({ versions: [californiaFrom('2026-01-01')] })
    const newTl = timeline({
      versions: [
        texasFrom('2026-07-01'),
        californiaFrom('2026-07-01', '2026-09-01'),
        version({ versionId: 'v-tx-2', validFrom: '2026-09-01', validTo: null, state: 'TX' }),
      ],
    })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([
      {
        categoryId: 'pay',
        date: '2026-01-01',
        fromPolicyIds: ['semi-monthly'],
        toPolicyIds: ['monthly'],
      },
      {
        categoryId: 'pay',
        date: '2026-09-01',
        fromPolicyIds: ['semi-monthly'],
        toPolicyIds: ['monthly'],
      },
    ])
  })

  it('keeps one entry per run when a boundary changes nothing about the pair', () => {
    const ctx = payContext()
    const oldTl = timeline({ versions: [texasFrom()] })
    // The employee stays in California; only the department changes on the second version.
    const newTl = timeline({
      versions: [
        texasFrom('2026-03-01'),
        version({
          versionId: 'v-ca-1',
          validFrom: '2026-03-01',
          validTo: '2026-07-01',
          state: 'CA',
          departmentId: 'dep-sales',
        }),
        version({
          versionId: 'v-ca-2',
          validFrom: '2026-07-01',
          validTo: null,
          state: 'CA',
          departmentId: 'dep-eng',
        }),
      ],
    })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([
      {
        categoryId: 'pay',
        date: '2026-03-01',
        fromPolicyIds: ['monthly'],
        toPolicyIds: ['semi-monthly'],
      },
    ])
  })

  it('reports a second entry when the difference itself changes during a run', () => {
    const ctx = companyContext({
      categories: [{ id: 'pay', key: 'pay', cardinality: 'one' }],
      defaults: [
        { categoryId: 'pay', policyId: 'monthly', validFrom: '2020-01-01', validTo: null },
      ],
      ruleVersions: [
        rule({
          ruleId: 'r-tx',
          groups: [include(cond('state', 'is', 'TX'))],
          policies: gives('pay', 'weekly'),
        }),
        rule({
          ruleId: 'r-ca',
          groups: [include(cond('state', 'is', 'CA'))],
          policies: gives('pay', 'semi-monthly'),
        }),
      ],
    })
    const oldTl = timeline({
      versions: [version({ versionId: 'v-or', validFrom: '2026-01-01', state: 'OR' })],
    })
    const newTl = timeline({
      versions: [texasFrom('2026-07-01'), californiaFrom('2026-07-01')],
    })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([
      {
        categoryId: 'pay',
        date: '2026-01-01',
        fromPolicyIds: ['monthly'],
        toPolicyIds: ['weekly'],
      },
      {
        categoryId: 'pay',
        date: '2026-07-01',
        fromPolicyIds: ['monthly'],
        toPolicyIds: ['semi-monthly'],
      },
    ])
  })

  it('ignores a change that only happens after to', () => {
    const ctx = payContext()
    const oldTl = timeline({ versions: [texasFrom()] })
    const newTl = timeline({
      versions: [texasFrom('2027-06-01'), californiaFrom('2027-06-01')],
    })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([])
  })

  it('reports a new hire on from = to as every category gaining a policy', () => {
    const ctx = companyContext({
      categories: [
        { id: 'pay', key: 'pay', cardinality: 'one' },
        { id: 'apps', key: 'apps', cardinality: 'many' },
      ],
      defaults: [
        { categoryId: 'pay', policyId: 'monthly', validFrom: '2020-01-01', validTo: null },
      ],
    })
    const oldTl = timeline({ versions: [] })
    const newTl = timeline({
      versions: [
        version({ versionId: 'v-hire', validFrom: '2027-01-05', validTo: null, state: 'TX' }),
      ],
    })

    // `apps` has no rule and no default, so it resolves to nothing on both sides and is not a change.
    expect(diffTimelines(ctx, oldTl, newTl, '2027-01-05', '2027-01-05')).toEqual([
      { categoryId: 'pay', date: '2027-01-05', fromPolicyIds: [], toPolicyIds: ['monthly'] },
    ])
  })

  it('orders entries by date and then by the category order of the company', () => {
    const ctx = companyContext({
      categories: [
        { id: 'pay', key: 'pay', cardinality: 'one' },
        { id: 'apps', key: 'apps', cardinality: 'one' },
      ],
      defaults: [
        { categoryId: 'pay', policyId: 'monthly', validFrom: '2020-01-01', validTo: null },
        { categoryId: 'apps', policyId: 'figma', validFrom: '2020-01-01', validTo: null },
      ],
      ruleVersions: [
        rule({
          ruleId: 'r-ca-pay',
          groups: [include(cond('state', 'is', 'CA'))],
          policies: gives('pay', 'semi-monthly'),
        }),
        rule({
          ruleId: 'r-ca-apps',
          groups: [include(cond('state', 'is', 'CA'))],
          policies: gives('apps', 'sketch'),
        }),
      ],
    })
    const oldTl = timeline({ versions: [texasFrom()] })
    const newTl = timeline({
      versions: [texasFrom('2026-07-01'), californiaFrom('2026-07-01')],
    })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([
      {
        categoryId: 'pay',
        date: '2026-07-01',
        fromPolicyIds: ['monthly'],
        toPolicyIds: ['semi-monthly'],
      },
      {
        categoryId: 'apps',
        date: '2026-07-01',
        fromPolicyIds: ['figma'],
        toPolicyIds: ['sketch'],
      },
    ])
  })

  it('reports nothing when only a rule shared by both sides changes', () => {
    const ctx = payContext()
    const oldTl = timeline({ versions: [texasFrom()] })
    const newTl = timeline({
      versions: [
        texasFrom('2026-07-01'),
        version({ versionId: 'v-tx-2', validFrom: '2026-01-01', validTo: null, state: 'TX' }),
      ],
    })

    expect(diffTimelines(ctx, oldTl, newTl, '2026-01-01', '2026-12-06')).toEqual([])
  })
})
