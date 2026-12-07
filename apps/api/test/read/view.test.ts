import { describe, expect, it } from 'vitest'
import {
  buildPoliciesOnDate,
  parseReason,
  stalePins,
  viewFromDecision,
  viewFromStored,
  type Catalogue,
  type CatalogueCategory,
  type StoredAssignment,
} from '../../src/read/view.js'
import { resolveAt } from '../../src/derive/build.js'
import type { EmployeeTimeline } from '../../src/derive/types.js'
import type { Override } from '../../src/resolver/types.js'
import {
  block,
  companyContext,
  gives,
  include,
  pin,
  rule,
  timeline,
  version,
} from '../helpers/resolver-builders.js'

const TODAY = '2026-12-06'

// The company lists its categories by key, so the catalogue order is the company's order.
const payCategory: CatalogueCategory = {
  id: 'cat-pay',
  key: 'pay',
  name: 'Pay schedule',
  cardinality: 'one',
}
const appCategory: CatalogueCategory = {
  id: 'cat-app',
  key: 'app',
  name: 'App access',
  cardinality: 'many',
}
const holidayCategory: CatalogueCategory = {
  id: 'cat-hol',
  key: 'holiday',
  name: 'Holiday calendar',
  cardinality: 'one',
}

const catalogueOf = (
  categories: readonly CatalogueCategory[],
  policyNames: Record<string, string> = {},
): Catalogue => ({ categories, policyNames: new Map(Object.entries(policyNames)) })

// An override is only live inside its range; every fixture here covers the whole fixture window.
const live = (override: Override): EmployeeTimeline['overrides'][number] => ({
  ...override,
  validFrom: '2024-01-01',
  validTo: null,
})

const storedRow = (
  o: Partial<StoredAssignment> & { id: string; policyId: string },
): StoredAssignment => ({
  employeeId: 'emp-1',
  categoryId: appCategory.id,
  source: 'rule',
  validFrom: '2024-01-01',
  validTo: null,
  reason: {},
  ...o,
})

const policyIdsOf = (rows: readonly { policyId: string }[]): string[] =>
  rows.map((row) => row.policyId)

describe('buildPoliciesOnDate', () => {
  it('reports nobody employed outside every version, on both paths, with no categories', () => {
    const ctx = companyContext({ categories: [payCategory] })
    const tl = timeline({ versions: [version({ validFrom: '2024-01-01', validTo: '2025-01-01' })] })
    const catalogue = catalogueOf([payCategory], { 'pol-bw': 'Bi-weekly' })

    for (const date of ['2023-06-01', '2026-12-06']) {
      const body = buildPoliciesOnDate({
        date,
        today: TODAY,
        employeeId: 'emp-1',
        catalogue,
        ctx,
        timeline: tl,
        stored: [storedRow({ id: 'row-1', policyId: 'pol-bw', categoryId: payCategory.id })],
      })

      expect(body).toEqual({
        date,
        employeeId: 'emp-1',
        employed: false,
        computed: date <= TODAY ? 'stored' : 'resolved',
        categories: [],
        policyNames: {},
      })
    }
  })

  it('resolves a future date with the same decisions resolveAt takes', () => {
    const ctx = companyContext({
      categories: [appCategory, payCategory],
      ruleVersions: [
        rule({
          ruleId: 'r-apps',
          policies: [...gives(appCategory.id, 'pol-figma'), ...gives(appCategory.id, 'pol-slack')],
          groups: [include()],
        }),
        rule({ ruleId: 'r-pay', policies: gives(payCategory.id, 'pol-bw'), groups: [include()] }),
      ],
    })
    const tl = timeline()
    const catalogue = catalogueOf([appCategory, payCategory], {
      'pol-figma': 'Figma',
      'pol-slack': 'Slack',
      'pol-bw': 'Bi-weekly',
    })
    const date = '2027-01-10'

    const body = buildPoliciesOnDate({
      date,
      today: TODAY,
      employeeId: 'emp-1',
      catalogue,
      ctx,
      timeline: tl,
      stored: [],
    })

    expect(body.computed).toBe('resolved')
    expect(body.employed).toBe(true)
    expect(body.categories.map((category) => category.categoryId)).toEqual([
      appCategory.id,
      payCategory.id,
    ])
    expect(
      body.categories.map((category) => ({
        outcome: category.outcome,
        policies: category.policies.map((policy) => [policy.policyId, policy.name, policy.source]),
      })),
    ).toEqual([
      {
        outcome: 'all_matches',
        policies: [
          ['pol-figma', 'Figma', 'rule'],
          ['pol-slack', 'Slack', 'rule'],
        ],
      },
      { outcome: 'picked', policies: [['pol-bw', 'Bi-weekly', 'rule']] },
    ])

    // The reason is the Resolver's own decision, verbatim.
    expect(body.categories.map((category) => category.reason)).toEqual(resolveAt(ctx, tl, date))

    // Nothing is stored for a future date, so no range is shown.
    const resolvedPolicies = body.categories.flatMap((category) => category.policies)
    expect(resolvedPolicies.every((policy) => !Object.hasOwn(policy, 'validFrom'))).toBe(true)
    expect(resolvedPolicies.every((policy) => !Object.hasOwn(policy, 'validTo'))).toBe(true)
  })

  it('reads stored rows with their ranges, names and the stored reason', () => {
    const ctx = companyContext({
      categories: [appCategory],
      ruleVersions: [
        rule({
          ruleId: 'r-apps',
          policies: [...gives(appCategory.id, 'pol-figma'), ...gives(appCategory.id, 'pol-slack')],
          groups: [include()],
        }),
      ],
    })
    const tl = timeline()
    const date = '2025-06-01'
    const [decision] = resolveAt(ctx, tl, date)

    const body = buildPoliciesOnDate({
      date,
      today: TODAY,
      employeeId: 'emp-1',
      catalogue: catalogueOf([appCategory], { 'pol-figma': 'Figma', 'pol-slack': 'Slack' }),
      ctx,
      timeline: tl,
      stored: [
        storedRow({
          id: 'row-slack',
          policyId: 'pol-slack',
          validFrom: '2025-01-01',
          reason: decision,
        }),
        storedRow({
          id: 'row-figma',
          policyId: 'pol-figma',
          validFrom: '2024-01-01',
          reason: decision,
        }),
      ],
    })

    expect(body.computed).toBe('stored')
    expect(body.employed).toBe(true)

    const [view] = body.categories
    if (view === undefined) throw new Error('no category')
    expect(view.policies).toEqual([
      {
        policyId: 'pol-figma',
        name: 'Figma',
        source: 'rule',
        validFrom: '2024-01-01',
        validTo: null,
      },
      {
        policyId: 'pol-slack',
        name: 'Slack',
        source: 'rule',
        validFrom: '2025-01-01',
        validTo: null,
      },
    ])
    expect(view.outcome).toBe('all_matches')
    expect(view.reason).toEqual(decision)
  })

  it('shows a gap for a one category and no match for a many category with no rows', () => {
    const ctx = companyContext({
      categories: [appCategory, payCategory],
      ruleVersions: [
        rule({
          ruleId: 'r-apps',
          policies: gives(appCategory.id, 'pol-slack'),
          groups: [include()],
        }),
        rule({ ruleId: 'r-pay', policies: gives(payCategory.id, 'pol-bw'), groups: [include()] }),
      ],
    })
    const tl = timeline()

    const body = buildPoliciesOnDate({
      date: '2025-06-01',
      today: TODAY,
      employeeId: 'emp-1',
      catalogue: catalogueOf([appCategory, payCategory], {
        'pol-slack': 'Slack',
        'pol-bw': 'Bi-weekly',
      }),
      ctx,
      timeline: tl,
      stored: [],
    })

    expect(body.categories.map((category) => [category.categoryId, category.outcome])).toEqual([
      [appCategory.id, 'none'],
      [payCategory.id, 'gap'],
    ])
    const [apps, pay] = body.categories
    expect(apps?.policies).toEqual([])
    expect(pay?.policies).toEqual([])

    // The live decision still explains what would have matched, without claiming any policy.
    expect(apps?.reason).toMatchObject({
      categoryId: appCategory.id,
      outcome: 'none',
      policies: [],
      winnerIsArbitrary: false,
      blocked: [],
    })
    expect(apps?.reason.candidates.map((candidate) => candidate.ruleId)).toEqual(['r-apps'])
    expect(pay?.reason.candidates.map((candidate) => candidate.ruleId)).toEqual(['r-pay'])
  })

  it('explains a many category with the row whose reason names exactly the policies held', () => {
    const ctx = companyContext({
      categories: [appCategory],
      ruleVersions: [
        rule({ ruleId: 'r-app', policies: gives(appCategory.id, 'pol-a'), groups: [include()] }),
        rule({
          ruleId: 'r-app-b',
          policies: gives(appCategory.id, 'pol-b'),
          groups: [include()],
          validFrom: '2025-01-01',
        }),
      ],
    })
    const tl = timeline()
    const earlier = resolveAt(ctx, tl, '2024-06-01')
    const later = resolveAt(ctx, tl, '2025-06-01')
    const [earlierReason] = earlier
    const [laterReason] = later
    if (earlierReason === undefined || laterReason === undefined) throw new Error('no decision')

    const rows = [
      // The later row carries the older reason; the older row names both policies now held.
      storedRow({ id: 'row-a', policyId: 'pol-a', validFrom: '2025-01-01', reason: earlierReason }),
      storedRow({ id: 'row-b', policyId: 'pol-b', validFrom: '2024-01-01', reason: laterReason }),
    ]
    const view = viewFromStored(appCategory, rows, undefined, new Map())

    expect(policyIdsOf(view.reason.policies)).toEqual(['pol-a', 'pol-b'])
    expect(view.reason.candidates.map((candidate) => candidate.ruleId)).toContain('r-app-b')

    // No row explains the set: the latest row wins, and the view still lists both policies.
    const stale = rows.map((row) => ({ ...row, reason: earlierReason }))
    const fallback = viewFromStored(appCategory, stale, undefined, new Map())
    expect(policyIdsOf(fallback.policies)).toEqual(['pol-a', 'pol-b'])
    expect(fallback.reason.candidates.map((candidate) => candidate.ruleId)).not.toContain('r-app-b')
  })

  it('filters the categories asked for, keeping company order', () => {
    const ctx = companyContext({
      categories: [appCategory, holidayCategory, payCategory],
      ruleVersions: [
        rule({ ruleId: 'r-pay', policies: gives(payCategory.id, 'pol-bw'), groups: [include()] }),
      ],
    })
    const catalogue = catalogueOf([appCategory, holidayCategory, payCategory])

    const body = buildPoliciesOnDate({
      date: '2025-06-01',
      today: TODAY,
      employeeId: 'emp-1',
      catalogue,
      ctx,
      timeline: timeline(),
      stored: [],
      categoryIds: new Set([payCategory.id, appCategory.id]),
    })

    expect(body.categories.map((category) => category.categoryId)).toEqual([
      appCategory.id,
      payCategory.id,
    ])
  })

  it('fails loudly on a stored reason that is not a decision', () => {
    expect(() => parseReason({ nonsense: true })).toThrow(/invalid_type/)
    expect(() =>
      viewFromStored(
        appCategory,
        [storedRow({ id: 'row-a', policyId: 'pol-a', reason: { nonsense: true } })],
        undefined,
        new Map(),
      ),
    ).toThrow(/invalid_type/)
  })
})

describe('viewFromDecision', () => {
  it('describes a category the Resolver never decided', () => {
    expect(viewFromDecision(payCategory, undefined, new Map())).toMatchObject({
      categoryId: payCategory.id,
      outcome: 'gap',
      policies: [],
      reason: { categoryId: payCategory.id, outcome: 'gap', policies: [], candidates: [] },
    })
    expect(viewFromDecision(appCategory, undefined, new Map())).toMatchObject({
      outcome: 'none',
      reason: { outcome: 'none' },
    })
  })
})

describe('stalePins', () => {
  const ctx = companyContext({
    categories: [appCategory, payCategory, holidayCategory],
    ruleVersions: [
      rule({ ruleId: 'r-pay', policies: gives(payCategory.id, 'pol-bw'), groups: [include()] }),
      rule({
        ruleId: 'r-holidays',
        policies: gives(holidayCategory.id, 'pol-us'),
        groups: [include()],
      }),
    ],
  })

  it('lists a pin a rule would hand out anyway, and nothing else', () => {
    const tl = timeline({
      overrides: [
        // Stale: the pay rule gives the same policy with the pin removed.
        live(pin('pol-bw', payCategory.id, 'pin-bw')),
        // Live: no rule gives the holiday policy, so the pin still decides.
        live(pin('pol-uk', holidayCategory.id, 'pin-uk')),
        // A block is never a stale pin, even when a rule gives the policy.
        live(block('pol-us', holidayCategory.id, 'block-us')),
      ],
    })

    expect(stalePins(ctx, tl, '2025-06-01')).toEqual([
      { overrideId: 'pin-bw', categoryId: payCategory.id, policyId: 'pol-bw' },
    ])
  })

  it('orders by the company category order, then the policy', () => {
    const tl = timeline({
      overrides: [
        live(pin('pol-us', holidayCategory.id, 'pin-us')),
        live(pin('pol-bw', payCategory.id, 'pin-bw')),
        live(pin('pol-figma', appCategory.id, 'pin-figma')),
      ],
    })
    const manyCtx = companyContext({
      categories: ctx.categories,
      ruleVersions: [
        ...ctx.ruleVersions,
        rule({
          ruleId: 'r-apps',
          policies: gives(appCategory.id, 'pol-figma'),
          groups: [include()],
        }),
      ],
    })

    expect(stalePins(manyCtx, tl, '2025-06-01').map((pinRef) => pinRef.overrideId)).toEqual([
      'pin-figma',
      'pin-bw',
      'pin-us',
    ])
  })

  it('lists nothing for someone who is not employed that day', () => {
    const tl = timeline({
      versions: [version({ validFrom: '2024-01-01', validTo: '2025-01-01' })],
      overrides: [live(pin('pol-bw', payCategory.id, 'pin-bw'))],
    })

    expect(stalePins(ctx, tl, '2026-06-01')).toEqual([])
  })

  it('sees what a pin overrides: with the pin REMOVED the rule wins, so the pin is stale', () => {
    const oneCategory = { id: 'cat-one', key: 'cat-one', name: 'One', cardinality: 'one' as const }
    const tl = timeline({ overrides: [live(pin('pol-bw', oneCategory.id, 'pin-bw'))] })
    const oneCtx = companyContext({
      categories: [{ id: oneCategory.id, key: oneCategory.key, cardinality: 'one' }],
      ruleVersions: [
        rule({ ruleId: 'r-pay', policies: gives(oneCategory.id, 'pol-bw'), groups: [include()] }),
      ],
    })

    expect(stalePins(oneCtx, tl, '2025-06-01')).toEqual([
      { overrideId: 'pin-bw', categoryId: oneCategory.id, policyId: 'pol-bw' },
    ])
    // Sanity: the same pin in a company whose rule gives another policy is not stale.
    const otherCtx = companyContext({
      categories: oneCtx.categories,
      ruleVersions: [
        rule({
          ruleId: 'r-pay',
          policies: gives(oneCategory.id, 'pol-other'),
          groups: [include()],
        }),
      ],
    })
    expect(stalePins(otherCtx, tl, '2025-06-01')).toEqual([])
  })
})
