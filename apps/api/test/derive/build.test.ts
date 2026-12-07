import { describe, expect, it } from 'vitest'
import {
  boundaryDates,
  buildInput,
  policySetByDate,
  resolveAt,
  segments,
} from '../../src/derive/build.js'
import type { Segment } from '../../src/derive/types.js'
import type { EmployeeSnapshot } from '../../src/resolver/types.js'
import {
  companyContext,
  cond,
  employee,
  exclude,
  gives,
  include,
  rule,
  timeline,
  version,
} from '../helpers/resolver-builders.js'

const snapshotKeys: (keyof EmployeeSnapshot)[] = [
  'employeeId',
  'employmentType',
  'payType',
  'country',
  'state',
  'departmentId',
  'workLocationId',
  'positionType',
  'positionLevel',
  'workMode',
  'managerId',
  'hireDate',
]

// Segments are compared on the fields the contract fixes; `reason` is the decision on the segment's
// latest resolved date, so it is asserted separately where it carries something worth pinning down.
const segmentOutline = (list: Segment[]) =>
  list.map(({ categoryId, policyId, source, validFrom, validTo }) => ({
    categoryId,
    policyId,
    source,
    validFrom,
    validTo,
  }))

describe('buildInput', () => {
  it('takes the version live on the date and treats validTo as exclusive', () => {
    const ctx = companyContext()
    const tl = timeline({
      versions: [
        version({ versionId: 'v1', validFrom: '2024-01-01', validTo: '2024-07-01', state: 'TX' }),
        version({ versionId: 'v2', validFrom: '2024-07-01', validTo: null, state: 'CA' }),
      ],
    })

    const june = buildInput(ctx, tl, '2024-06-30').employee
    expect(june).toEqual(employee({ state: 'TX' }))
    expect(Object.keys(june ?? {}).toSorted()).toEqual(snapshotKeys.toSorted())
    expect(buildInput(ctx, tl, '2024-07-01').employee).toEqual(employee({ state: 'CA' }))
  })

  it.each(['2023-12-31', '2025-10-01', '2026-05-05'])(
    'reports no employee on %s (outside every version range)',
    (date) => {
      const ctx = companyContext({
        ruleVersions: [rule({ ruleId: 'r-base', policies: gives('vacation', 'vac-15') })],
      })
      const tl = timeline({
        versions: [version({ validFrom: '2024-01-01', validTo: '2025-10-01' })],
        memberships: [{ groupId: 'g1', validFrom: '2024-01-01', validTo: null }],
        reportRanges: [{ validFrom: '2024-01-01', validTo: null }],
      })

      const built = buildInput(ctx, tl, date)

      expect(built.employee).toBeNull()
      expect(built.derived).toEqual({ managesAnyone: false, tenureMonths: 0, groupIds: [] })
      expect(built.rules.map((entry) => entry.ruleVersionId)).toEqual(['r-base-v1'])
    },
  )

  const tenureCases: Array<[string, number]> = [
    ['2026-12-06', 23],
    ['2026-12-07', 24],
  ]

  it.each(tenureCases)('reports the tenure on %s as %i months', (date, months) => {
    const ctx = companyContext()
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
    })

    expect(buildInput(ctx, tl, date).derived.tenureMonths).toBe(months)
  })

  it('keeps memberships in range, sorted by group id, with validTo exclusive', () => {
    const ctx = companyContext()
    const tl = timeline({
      versions: [version({ validFrom: '2024-01-01' })],
      memberships: [
        { groupId: 'g2', validFrom: '2026-01-01', validTo: null },
        { groupId: 'g1', validFrom: '2026-06-15', validTo: null },
        { groupId: 'g3', validFrom: '2020-01-01', validTo: '2026-06-15' },
        { groupId: 'g4', validFrom: '2026-06-16', validTo: null },
      ],
    })

    expect(buildInput(ctx, tl, '2026-06-15').derived.groupIds).toEqual(['g1', 'g2'])
  })

  it('keeps active overrides only, stripped and sorted by override id', () => {
    const ctx = companyContext()
    const tl = timeline({
      versions: [version({ validFrom: '2024-01-01' })],
      overrides: [
        {
          overrideId: 'ov-b',
          kind: 'pin',
          policyId: 'vac-20',
          categoryId: 'vacation',
          validFrom: '2026-01-01',
          validTo: null,
        },
        {
          overrideId: 'ov-a',
          kind: 'block',
          policyId: 'figma',
          categoryId: 'apps',
          validFrom: '2026-06-15',
          validTo: '2026-12-31',
        },
        {
          overrideId: 'ov-c',
          kind: 'pin',
          policyId: 'vac-15',
          categoryId: 'vacation',
          validFrom: '2020-01-01',
          validTo: '2026-06-15',
        },
        {
          overrideId: 'ov-d',
          kind: 'pin',
          policyId: 'vac-15',
          categoryId: 'vacation',
          validFrom: '2026-06-16',
          validTo: null,
        },
      ],
    })

    expect(buildInput(ctx, tl, '2026-06-15').overrides).toEqual([
      { overrideId: 'ov-a', kind: 'block', policyId: 'figma', categoryId: 'apps' },
      { overrideId: 'ov-b', kind: 'pin', policyId: 'vac-20', categoryId: 'vacation' },
    ])
  })

  it('keeps rule versions live on the date, sorted by rule id then version id', () => {
    const ctx = companyContext({
      ruleVersions: [
        rule({ ruleId: 'r-b', ruleVersionId: 'r-b-v1', validFrom: '2026-06-15' }),
        rule({ ruleId: 'r-a', ruleVersionId: 'r-a-v1', validFrom: '2020-01-01' }),
        rule({
          ruleId: 'r-a',
          ruleVersionId: 'r-a-v2',
          validFrom: '2026-01-01',
          validTo: '2026-06-15',
        }),
        rule({ ruleId: 'r-c', ruleVersionId: 'r-c-v1', validFrom: '2026-06-16' }),
      ],
    })
    const tl = timeline({ versions: [version({ validFrom: '2024-01-01' })] })

    expect(buildInput(ctx, tl, '2026-06-15').rules.map((entry) => entry.ruleVersionId)).toEqual([
      'r-a-v1',
      'r-b-v1',
    ])
  })

  it('keeps category order and cardinality, drops the key and resolves defaults in range', () => {
    const ctx = companyContext({
      categories: [
        { id: 'vacation', key: 'vac', cardinality: 'one' },
        { id: 'apps', key: 'applications', cardinality: 'many' },
      ],
      defaults: [
        { categoryId: 'vacation', policyId: 'vac-15', validFrom: '2026-03-01', validTo: null },
      ],
    })
    const tl = timeline({ versions: [version({ validFrom: '2024-01-01' })] })

    expect(buildInput(ctx, tl, '2026-02-28').categories).toEqual([
      { id: 'vacation', cardinality: 'one', defaultPolicyId: null },
      { id: 'apps', cardinality: 'many', defaultPolicyId: null },
    ])
    expect(buildInput(ctx, tl, '2026-03-01').categories).toEqual([
      { id: 'vacation', cardinality: 'one', defaultPolicyId: 'vac-15' },
      { id: 'apps', cardinality: 'many', defaultPolicyId: null },
    ])
  })

  const managesAnyoneCases: Array<[string, boolean]> = [
    ['2026-12-06', true],
    ['2026-12-07', false],
  ]

  it.each(managesAnyoneCases)('sets managesAnyone on %s to %s', (date, expected) => {
    const ctx = companyContext()
    const tl = timeline({
      versions: [version({ validFrom: '2024-01-01' })],
      reportRanges: [{ validFrom: '2024-01-01', validTo: '2026-12-07' }],
    })

    expect(buildInput(ctx, tl, date).derived.managesAnyone).toBe(expected)
  })

  it('does not mutate the company context or the timeline', () => {
    const ctx = companyContext({
      categories: [
        { id: 'vacation', key: 'vacation', cardinality: 'one' },
        { id: 'apps', key: 'apps', cardinality: 'many' },
      ],
      defaults: [
        { categoryId: 'vacation', policyId: 'vac-15', validFrom: '2026-01-01', validTo: null },
      ],
      ruleVersions: [
        rule({ ruleId: 'r-b', policies: gives('vacation', 'vac-20') }),
        rule({ ruleId: 'r-a', policies: gives('vacation', 'vac-15') }),
      ],
    })
    const tl = timeline({
      versions: [version({ versionId: 'v1', validFrom: '2024-01-01' })],
      memberships: [
        { groupId: 'g2', validFrom: '2024-01-01', validTo: null },
        { groupId: 'g1', validFrom: '2024-01-01', validTo: null },
      ],
      overrides: [
        {
          overrideId: 'ov-z',
          kind: 'pin',
          policyId: 'vac-20',
          categoryId: 'vacation',
          validFrom: '2020-01-01',
          validTo: null,
        },
        {
          overrideId: 'ov-a',
          kind: 'pin',
          policyId: 'vac-15',
          categoryId: 'vacation',
          validFrom: '2020-01-01',
          validTo: null,
        },
      ],
      reportRanges: [{ validFrom: '2024-01-01', validTo: null }],
    })
    const ctxBefore = structuredClone(ctx)
    const tlBefore = structuredClone(tl)

    const built = buildInput(ctx, tl, '2026-06-15')

    expect(ctx).toEqual(ctxBefore)
    expect(tl).toEqual(tlBefore)
    expect(built.rules.map((entry) => entry.ruleId)).toEqual(['r-a', 'r-b'])
    expect(built.overrides.map((entry) => entry.overrideId)).toEqual(['ov-a', 'ov-z'])
    expect(built.derived.groupIds).toEqual(['g1', 'g2'])
  })
})

describe('boundaryDates', () => {
  it('returns the sorted, de-duplicated dates in (from, to] from every timeline and rule range', () => {
    const ctx = companyContext({
      categories: [
        { id: 'vacation', key: 'vacation', cardinality: 'one' },
        { id: 'apps', key: 'apps', cardinality: 'many' },
      ],
      defaults: [
        {
          categoryId: 'vacation',
          policyId: 'vac-15',
          validFrom: '2025-10-01',
          validTo: '2025-12-31',
        },
        { categoryId: 'apps', policyId: 'figma', validFrom: '2024-01-01', validTo: null },
      ],
      ruleVersions: [
        rule({
          ruleId: 'r-boundary',
          validFrom: '2025-06-01',
          validTo: '2025-08-15',
          policies: gives('vacation', 'vac-20'),
        }),
        rule({
          ruleId: 'r-old',
          validFrom: '2024-06-01',
          validTo: '2024-12-31',
          policies: gives('vacation', 'vac-15'),
        }),
        rule({
          ruleId: 'r-future',
          validFrom: '2026-01-15',
          policies: gives('vacation', 'vac-20'),
        }),
      ],
    })
    const tl = timeline({
      versions: [
        version({ versionId: 'v1', validFrom: '2024-01-01', validTo: '2025-06-01' }),
        version({ versionId: 'v2', validFrom: '2025-06-01', validTo: null }),
      ],
      memberships: [
        { groupId: 'g1', validFrom: '2025-03-01', validTo: '2025-09-01' },
        { groupId: 'g2', validFrom: '2024-01-01', validTo: null },
        { groupId: 'g3', validFrom: '2026-02-01', validTo: null },
      ],
      overrides: [
        {
          overrideId: 'ov-from',
          kind: 'pin',
          policyId: 'vac-20',
          categoryId: 'vacation',
          validFrom: '2025-01-01',
          validTo: '2025-04-01',
        },
        {
          overrideId: 'ov-1',
          kind: 'pin',
          policyId: 'vac-20',
          categoryId: 'vacation',
          validFrom: '2025-05-01',
          validTo: '2025-11-30',
        },
      ],
      reportRanges: [
        { validFrom: '2025-02-01', validTo: '2025-12-31' },
        { validFrom: '2025-07-01', validTo: '2026-01-01' },
      ],
    })

    // `from` is never returned even though ov-from starts on it; a range ending on `to` is.
    expect(boundaryDates(ctx, tl, '2025-01-01', '2025-12-31')).toEqual([
      '2025-02-01',
      '2025-03-01',
      '2025-04-01',
      '2025-05-01',
      '2025-06-01',
      '2025-07-01',
      '2025-08-15',
      '2025-09-01',
      '2025-10-01',
      '2025-11-30',
      '2025-12-31',
    ])
  })

  const anniversaryCases: Array<[string, boolean]> = [
    ['2027-01-01', true],
    ['2026-12-06', false],
  ]

  it.each(anniversaryCases)(
    'returns the 24-month tenure anniversary for to = %s: %s',
    (to, expected) => {
      const ctx = companyContext({
        ruleVersions: [
          rule({
            ruleId: 'r-senior',
            groups: [include(cond('tenure_months', 'gte', 24))],
            policies: gives('vacation', 'vac-20'),
          }),
        ],
      })
      const tl = timeline({
        versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
      })

      const dates = boundaryDates(ctx, tl, '2026-01-01', to)

      expect(dates.includes('2026-12-07')).toBe(expected)
    },
  )

  it('returns the clamped leap-day anniversary for a hire on 31 January (R8)', () => {
    const ctx = companyContext({
      ruleVersions: [
        rule({
          ruleId: 'r-tenure',
          groups: [include(cond('tenure_months', 'gte', 1))],
          policies: gives('vacation', 'vac-20'),
        }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-01-31', hireDate: '2024-01-31' })],
    })

    const dates = boundaryDates(ctx, tl, '2024-01-31', '2024-03-15')

    expect(dates).toContain('2024-02-29')
    expect(dates).not.toContain('2024-02-28')
  })

  it('counts tenure values from exclude groups and from lt conditions', () => {
    const ctx = companyContext({
      ruleVersions: [
        rule({
          ruleId: 'r-mixed',
          groups: [
            include(cond('tenure_months', 'gte', 3)),
            exclude(cond('tenure_months', 'lt', 6)),
          ],
          policies: gives('vacation', 'vac-20'),
        }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
    })

    const dates = boundaryDates(ctx, tl, '2025-01-01', '2026-01-01')

    expect(dates).toContain('2025-03-07')
    expect(dates).toContain('2025-06-07')
  })

  const emptyCases: Array<[string, string]> = [
    ['2025-01-01', '2025-01-01'],
    ['2025-06-01', '2025-01-01'],
  ]

  it.each(emptyCases)('returns no dates when from %s is not before to %s', (from, to) => {
    const ctx = companyContext({
      defaults: [
        {
          categoryId: 'vacation',
          policyId: 'vac-15',
          validFrom: '2025-02-01',
          validTo: '2025-03-01',
        },
      ],
      ruleVersions: [rule({ ruleId: 'r-base', validFrom: '2025-02-15', validTo: '2025-03-15' })],
    })
    const tl = timeline({
      versions: [version({ versionId: 'v1', validFrom: '2024-01-01', validTo: '2025-06-15' })],
    })

    expect(boundaryDates(ctx, tl, from, to)).toEqual([])
  })
})

describe('resolveAt (R8)', () => {
  const ctx = companyContext({
    categories: [{ id: 'vacation', key: 'vacation', cardinality: 'one' }],
    ruleVersions: [
      rule({
        ruleId: 'r-tenure',
        groups: [include(cond('tenure_months', 'gte', 1))],
        policies: gives('vacation', 'vac-20'),
      }),
    ],
  })
  const tl = timeline({ versions: [version({ validFrom: '2024-01-31', hireDate: '2024-01-31' })] })

  it('is a gap on 28 Feb 2024, one day short of one month of tenure', () => {
    const [decision] = resolveAt(ctx, tl, '2024-02-28')

    expect(decision?.outcome).toBe('gap')
    expect(decision?.policies).toEqual([])
  })

  it('picks vac-20 on 29 Feb 2024, when tenure reaches one month', () => {
    const [decision] = resolveAt(ctx, tl, '2024-02-29')

    expect(decision?.outcome).toBe('picked')
    expect(decision?.policies).toEqual([
      { policyId: 'vac-20', source: 'rule', ruleVersionIds: ['r-tenure-v1'] },
    ])
  })

  it('reports tenureMonths 0 on 28 Feb and 1 on 29 Feb', () => {
    expect(buildInput(ctx, tl, '2024-02-28').derived.tenureMonths).toBe(0)
    expect(buildInput(ctx, tl, '2024-02-29').derived.tenureMonths).toBe(1)
  })
})

describe('segments', () => {
  it('splits vacation when tenure reaches 24 months (pure part of C1)', () => {
    const ctx = companyContext({
      categories: [{ id: 'vacation', key: 'vacation', cardinality: 'one' }],
      ruleVersions: [
        rule({ ruleId: 'r-base', validFrom: '2020-01-01', policies: gives('vacation', 'vac-15') }),
        rule({
          ruleId: 'r-senior',
          groups: [include(cond('tenure_months', 'gte', 24))],
          policies: gives('vacation', 'vac-20'),
        }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
    })

    const result = segments(ctx, tl, '2024-12-07', '2026-12-31')

    expect(segmentOutline(result)).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: '2026-12-07',
      },
      {
        categoryId: 'vacation',
        policyId: 'vac-20',
        source: 'rule',
        validFrom: '2026-12-07',
        validTo: null,
      },
    ])
    const senior = result.find((segment) => segment.policyId === 'vac-20')
    expect(senior?.reason.outcome).toBe('picked')
    expect(senior?.reason.decidedAt).toBe('specificity')
  })

  it('merges a boundary that changes no decision into one open segment', () => {
    const ctx = companyContext({
      categories: [{ id: 'vacation', key: 'vacation', cardinality: 'one' }],
      ruleVersions: [
        rule({ ruleId: 'r-base', validFrom: '2020-01-01', policies: gives('vacation', 'vac-15') }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
      memberships: [{ groupId: 'g1', validFrom: '2025-03-01', validTo: null }],
    })

    expect(segmentOutline(segments(ctx, tl, '2024-12-07', '2025-12-31'))).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: null,
      },
    ])
  })

  it('splits one policy into rule, override, rule when a pin covers the middle', () => {
    const ctx = companyContext({
      categories: [{ id: 'vacation', key: 'vacation', cardinality: 'one' }],
      ruleVersions: [
        rule({ ruleId: 'r-base', validFrom: '2020-01-01', policies: gives('vacation', 'vac-15') }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
      overrides: [
        {
          overrideId: 'pin-vac-15',
          kind: 'pin',
          policyId: 'vac-15',
          categoryId: 'vacation',
          validFrom: '2025-06-01',
          validTo: '2025-09-01',
        },
      ],
    })

    const result = segments(ctx, tl, '2024-12-07', '2026-12-06')

    expect(segmentOutline(result)).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: '2025-06-01',
      },
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'override',
        validFrom: '2025-06-01',
        validTo: '2025-09-01',
      },
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2025-09-01',
        validTo: null,
      },
    ])
    const pinned = result.find((segment) => segment.source === 'override')
    expect(pinned?.reason.outcome).toBe('pinned')
  })

  it('explains an open segment with the decision of its latest resolved date', () => {
    const ctx = companyContext({
      categories: [{ id: 'vacation', key: 'vacation', cardinality: 'one' }],
      ruleVersions: [
        rule({
          ruleId: 'r-base',
          validFrom: '2020-01-01',
          priority: 1,
          policies: gives('vacation', 'vac-15'),
        }),
        rule({
          ruleId: 'r-late',
          validFrom: '2025-06-01',
          priority: 9,
          policies: gives('vacation', 'vac-20'),
        }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
    })

    const result = segments(ctx, tl, '2024-12-07', '2026-12-06')

    // The policy never changes, so the boundary at 2025-06-01 merges: one open segment.
    expect(segmentOutline(result)).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: null,
      },
    ])
    const [segment] = result
    expect(segment?.reason.outcome).toBe('picked')
    expect(segment?.reason.decidedAt).toBe('priority')
    // The late rule lost on 2025-06-01 and must stay visible in the reason of the open row.
    expect(segment?.reason.candidates.map(({ ruleId, lostAt }) => ({ ruleId, lostAt }))).toEqual([
      { ruleId: 'r-base', lostAt: undefined },
      { ruleId: 'r-late', lostAt: 'priority' },
    ])
  })

  it('explains a closed segment with the decision of the last date it was held', () => {
    const ctx = companyContext({
      categories: [{ id: 'vacation', key: 'vacation', cardinality: 'one' }],
      ruleVersions: [
        rule({
          ruleId: 'r-base',
          validFrom: '2020-01-01',
          priority: 1,
          policies: gives('vacation', 'vac-15'),
        }),
        rule({
          ruleId: 'r-late',
          validFrom: '2025-06-01',
          priority: 9,
          policies: gives('vacation', 'vac-20'),
        }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
      overrides: [
        {
          overrideId: 'pin-vac-20',
          kind: 'pin',
          policyId: 'vac-20',
          categoryId: 'vacation',
          validFrom: '2026-01-01',
          validTo: '2026-06-01',
        },
      ],
    })

    const result = segments(ctx, tl, '2024-12-07', '2026-12-06')

    expect(segmentOutline(result)).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: '2026-01-01',
      },
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2026-06-01',
        validTo: null,
      },
      {
        categoryId: 'vacation',
        policyId: 'vac-20',
        source: 'override',
        validFrom: '2026-01-01',
        validTo: '2026-06-01',
      },
    ])
    // The first segment was held on 2024-12-07 and 2025-06-01; only the later decision tells why.
    const [closed] = result
    expect(closed?.reason.decidedAt).toBe('priority')
    expect(closed?.reason.candidates.map(({ ruleId, lostAt }) => ({ ruleId, lostAt }))).toEqual([
      { ruleId: 'r-base', lostAt: undefined },
      { ruleId: 'r-late', lostAt: 'priority' },
    ])
    expect(result[2]?.reason.outcome).toBe('pinned')
  })

  it('ends every segment on the last version validTo when the employee leaves', () => {
    const ctx = companyContext({
      categories: [
        { id: 'vacation', key: 'vacation', cardinality: 'one' },
        { id: 'apps', key: 'apps', cardinality: 'many' },
      ],
      ruleVersions: [
        rule({ ruleId: 'r-vacation', policies: gives('vacation', 'vac-15') }),
        rule({ ruleId: 'r-apps', policies: gives('apps', 'figma') }),
      ],
    })
    const tl = timeline({
      versions: [
        version({ validFrom: '2024-12-07', hireDate: '2024-12-07', validTo: '2025-10-01' }),
      ],
    })

    expect(segmentOutline(segments(ctx, tl, '2024-12-07', '2026-12-06'))).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: '2025-10-01',
      },
      {
        categoryId: 'apps',
        policyId: 'figma',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: '2025-10-01',
      },
    ])
  })

  it('ignores a rule version that starts after to', () => {
    const ctx = companyContext({
      categories: [{ id: 'vacation', key: 'vacation', cardinality: 'one' }],
      ruleVersions: [
        rule({ ruleId: 'r-base', policies: gives('vacation', 'vac-15') }),
        rule({
          ruleId: 'r-future',
          validFrom: '2027-01-01',
          policies: gives('vacation', 'vac-20'),
        }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
    })

    expect(boundaryDates(ctx, tl, '2024-12-07', '2026-12-06')).not.toContain('2027-01-01')
    expect(segmentOutline(segments(ctx, tl, '2024-12-07', '2026-12-06'))).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: null,
      },
    ])
  })

  it('starts a segment at from when the policy is already held on from', () => {
    const ctx = companyContext({
      categories: [{ id: 'vacation', key: 'vacation', cardinality: 'one' }],
      ruleVersions: [
        rule({ ruleId: 'r-base', validFrom: '2020-01-01', policies: gives('vacation', 'vac-15') }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
    })

    expect(segmentOutline(segments(ctx, tl, '2025-03-01', '2025-12-31'))).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2025-03-01',
        validTo: null,
      },
    ])
  })

  it('orders segments by category order, then policy id, then validFrom', () => {
    const ctx = companyContext({
      categories: [
        { id: 'vacation', key: 'vacation', cardinality: 'one' },
        { id: 'apps', key: 'apps', cardinality: 'many' },
      ],
      ruleVersions: [
        rule({ ruleId: 'r-apps', policies: gives('apps', 'app-b', 'app-a') }),
        rule({ ruleId: 'r-vacation', policies: gives('vacation', 'vac-15') }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
      overrides: [
        {
          overrideId: 'pin-app-b',
          kind: 'pin',
          policyId: 'app-b',
          categoryId: 'apps',
          validFrom: '2025-06-01',
          validTo: '2025-09-01',
        },
      ],
    })

    expect(segmentOutline(segments(ctx, tl, '2024-12-07', '2026-12-06'))).toEqual([
      {
        categoryId: 'vacation',
        policyId: 'vac-15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: null,
      },
      {
        categoryId: 'apps',
        policyId: 'app-a',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: null,
      },
      {
        categoryId: 'apps',
        policyId: 'app-b',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: '2025-06-01',
      },
      {
        categoryId: 'apps',
        policyId: 'app-b',
        source: 'override',
        validFrom: '2025-06-01',
        validTo: '2025-09-01',
      },
      {
        categoryId: 'apps',
        policyId: 'app-b',
        source: 'rule',
        validFrom: '2025-09-01',
        validTo: null,
      },
    ])
  })
})

describe('policySetByDate', () => {
  it('returns one entry per resolved date with the policy set of each category in ctx order', () => {
    const ctx = companyContext({
      categories: [
        { id: 'vacation', key: 'vacation', cardinality: 'one' },
        { id: 'learning', key: 'learning', cardinality: 'one' },
      ],
      ruleVersions: [
        rule({ ruleId: 'r-base', validFrom: '2020-01-01', policies: gives('vacation', 'vac-15') }),
        rule({
          ruleId: 'r-senior',
          groups: [include(cond('tenure_months', 'gte', 24))],
          policies: gives('vacation', 'vac-20'),
        }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
    })

    expect(policySetByDate(ctx, tl, '2024-12-07', '2026-12-31')).toEqual([
      {
        date: '2024-12-07',
        categories: [
          { categoryId: 'vacation', policyIds: ['vac-15'] },
          { categoryId: 'learning', policyIds: [] },
        ],
      },
      {
        date: '2026-12-07',
        categories: [
          { categoryId: 'vacation', policyIds: ['vac-20'] },
          { categoryId: 'learning', policyIds: [] },
        ],
      },
    ])
  })

  it('sorts and de-duplicates the policy ids of a many category', () => {
    const ctx = companyContext({
      categories: [{ id: 'apps', key: 'apps', cardinality: 'many' }],
      ruleVersions: [
        rule({ ruleId: 'r-apps-1', policies: gives('apps', 'figma', 'figjam') }),
        rule({ ruleId: 'r-apps-2', policies: gives('apps', 'figma') }),
      ],
    })
    const tl = timeline({
      versions: [version({ validFrom: '2024-12-07', hireDate: '2024-12-07' })],
    })

    expect(policySetByDate(ctx, tl, '2024-12-07', '2024-12-07')).toEqual([
      { date: '2024-12-07', categories: [{ categoryId: 'apps', policyIds: ['figjam', 'figma'] }] },
    ])
  })
})
