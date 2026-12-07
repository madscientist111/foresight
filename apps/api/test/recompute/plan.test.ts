import { describe, expect, it } from 'vitest'
import type { Segment } from '../../src/derive/types.js'
import {
  isEmptyPlan,
  planEmployeeWrites,
  type EmployeePlan,
  type PlanInput,
  type PlannedInsert,
  type StoredAssignment,
} from '../../src/recompute/plan.js'
import type { CategoryDecision } from '../../src/resolver/types.js'

type Source = Segment['source']

const PAY = 'cat-pay'
const VAC = 'cat-vac'
const HOL = 'cat-hol'
const APPS = 'cat-apps'

// A decision that holds one policy; `tag` makes two otherwise equal reasons differ.
const decision = (
  categoryId: string,
  policyId: string,
  source: Source,
  tag = '',
): CategoryDecision => ({
  categoryId,
  outcome: source === 'override' ? 'pinned' : source === 'default' ? 'default' : 'picked',
  policies: [{ policyId, source, ruleVersionIds: tag === '' ? [] : [tag] }],
  winnerIsArbitrary: false,
  candidates: [],
  blocked: [],
})

const seg = (
  categoryId: string,
  policyId: string,
  source: Source,
  validFrom: string,
  validTo: string | null,
  tag = '',
): Segment => ({
  categoryId,
  policyId,
  source,
  validFrom,
  validTo,
  reason: decision(categoryId, policyId, source, tag),
})

// Stored reasons went through jsonb: keys come back in another order and undefined keys are gone.
const reorderKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(reorderKeys)
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
    return Object.fromEntries(entries.toReversed().map(([key, entry]) => [key, reorderKeys(entry)]))
  }
  return value
}

const row = (
  id: string,
  categoryId: string,
  policyId: string,
  source: Source,
  validFrom: string,
  validTo: string | null,
  tag = '',
): StoredAssignment => ({
  id,
  categoryId,
  policyId,
  source,
  validFrom,
  validTo,
  reason: reorderKeys({ ...decision(categoryId, policyId, source, tag), decidedAt: undefined }),
})

const compare = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

// The plan's output order is not part of the contract; tests compare sorted copies.
const normalized = (plan: EmployeePlan) => ({
  inserts: plan.inserts.toSorted(
    (a, b) =>
      compare(a.categoryId, b.categoryId) ||
      compare(a.policyId, b.policyId) ||
      compare(a.validFrom, b.validFrom),
  ),
  updates: plan.updates.toSorted((a, b) => compare(a.id, b.id)),
  deletes: plan.deletes.toSorted(compare),
  changes: plan.changes.toSorted(
    (a, b) => compare(a.categoryId, b.categoryId) || compare(a.effectiveDate, b.effectiveDate),
  ),
})

const outline = (insert: PlannedInsert) => ({
  categoryId: insert.categoryId,
  policyId: insert.policyId,
  source: insert.source,
  validFrom: insert.validFrom,
  validTo: insert.validTo,
})

// Applies a plan to the stored rows the way the worker does, so a second plan can be checked.
const applyPlan = (stored: readonly StoredAssignment[], plan: EmployeePlan): StoredAssignment[] => {
  const deleted = new Set(plan.deletes)
  const updated = stored
    .filter((entry) => !deleted.has(entry.id))
    .map((entry) => {
      const update = plan.updates.find((candidate) => candidate.id === entry.id)
      if (update === undefined) return entry
      return {
        ...entry,
        ...(update.validTo !== undefined ? { validTo: update.validTo } : {}),
        ...(update.reason !== undefined ? { reason: reorderKeys(update.reason) } : {}),
      }
    })
  const inserted = plan.inserts.map((insert, index) => ({
    id: `new-${index}`,
    ...outline(insert),
    reason: reorderKeys(insert.reason),
  }))
  return [...updated, ...inserted]
}

const overlaps = (a: StoredAssignment, b: StoredAssignment): boolean =>
  (a.validTo === null || b.validFrom < a.validTo) && (b.validTo === null || a.validFrom < b.validTo)

// After any plan: no two rows of one policy overlap, and no two rows of one key touch (maximal ranges).
const assertCanonical = (rows: readonly StoredAssignment[]): void => {
  for (const a of rows) {
    if (a.validTo !== null) expect(a.validTo > a.validFrom, `${a.id} has an empty range`).toBe(true)
    for (const b of rows) {
      if (a === b) continue
      if (a.policyId === b.policyId) {
        expect(overlaps(a, b), `${a.id} overlaps ${b.id}`).toBe(false)
      }
      if (a.categoryId === b.categoryId && a.policyId === b.policyId && a.source === b.source) {
        expect(a.validTo === b.validFrom, `${a.id} touches ${b.id}: not maximal`).toBe(false)
      }
    }
  }
}

// Every case is also a repeat: applying its plan and planning again must change nothing.
const planAndRepeat = (input: PlanInput): EmployeePlan => {
  const plan = planEmployeeWrites(input)
  const after = applyPlan(input.stored, plan)
  assertCanonical(after)
  const again = planEmployeeWrites({ ...input, stored: after })
  expect(normalized(again)).toEqual({ inserts: [], updates: [], deletes: [], changes: [] })
  expect(isEmptyPlan(again)).toBe(true)
  return plan
}

describe('planEmployeeWrites', () => {
  it('1. nothing stored, two segments: two inserts and a change row at each start', () => {
    const desired = [
      seg(VAC, 'v15', 'rule', '2024-12-07', '2026-07-01'),
      seg(VAC, 'v20', 'rule', '2026-07-01', null),
    ]
    const plan = normalized(
      planAndRepeat({ stored: [], desired, from: '2024-12-07', today: '2026-12-06' }),
    )

    expect(plan.inserts.map(outline)).toEqual([
      {
        categoryId: VAC,
        policyId: 'v15',
        source: 'rule',
        validFrom: '2024-12-07',
        validTo: '2026-07-01',
      },
      { categoryId: VAC, policyId: 'v20', source: 'rule', validFrom: '2026-07-01', validTo: null },
    ])
    expect(plan.inserts.map((insert) => insert.reason)).toEqual(
      desired.map((entry) => entry.reason),
    )
    expect(plan.updates).toEqual([])
    expect(plan.deletes).toEqual([])
    expect(plan.changes).toEqual([
      { categoryId: VAC, effectiveDate: '2024-12-07', before: [], after: ['v15'] },
      { categoryId: VAC, effectiveDate: '2026-07-01', before: [], after: ['v20'] },
    ])
  })

  it('2. stored equals desired: empty plan, whatever order jsonb gave the reason keys', () => {
    const stored = [
      row('s1', PAY, 'p-bi', 'rule', '2024-12-07', null),
      row('s2', VAC, 'v15', 'rule', '2024-12-07', '2026-03-01'),
      row('s3', VAC, 'v20', 'rule', '2026-03-01', null),
    ]
    const desired = [
      seg(PAY, 'p-bi', 'rule', '2026-01-01', null),
      seg(VAC, 'v15', 'rule', '2026-01-01', '2026-03-01'),
      seg(VAC, 'v20', 'rule', '2026-03-01', null),
    ]
    const plan = planAndRepeat({ stored, desired, from: '2026-01-01', today: '2026-12-06' })

    expect(isEmptyPlan(plan)).toBe(true)
    expect(normalized(plan)).toEqual({ inserts: [], updates: [], deletes: [], changes: [] })
  })

  it('3. tenure crossing at today: cut, insert and ONE change row dated today', () => {
    const stored = [row('s15', VAC, 'v15', 'rule', '2024-12-07', null)]
    const desired = [
      seg(VAC, 'v15', 'rule', '2024-12-07', '2026-12-07'),
      seg(VAC, 'v20', 'rule', '2026-12-07', null),
    ]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-12-07', today: '2026-12-07' }),
    )

    expect(plan.updates).toEqual([{ id: 's15', validTo: '2026-12-07' }])
    expect(plan.inserts.map(outline)).toEqual([
      { categoryId: VAC, policyId: 'v20', source: 'rule', validFrom: '2026-12-07', validTo: null },
    ])
    expect(plan.deletes).toEqual([])
    expect(plan.changes).toEqual([
      { categoryId: VAC, effectiveDate: '2026-12-07', before: ['v15'], after: ['v20'] },
    ])
  })

  it('4a. a row continued across from with the same end: no write', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2025-01-01', null)]
    const desired = [seg(PAY, 'p-bi', 'rule', '2026-03-01', null)]
    const plan = planAndRepeat({ stored, desired, from: '2026-03-01', today: '2026-12-06' })

    expect(isEmptyPlan(plan)).toBe(true)
  })

  it('4b. a row continued across from with a new end: update of valid_to only', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2025-01-01', null)]
    const desired = [seg(PAY, 'p-bi', 'rule', '2026-03-01', '2026-09-01')]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-03-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's1', validTo: '2026-09-01' }])
    expect(plan.updates[0]).not.toHaveProperty('reason')
    expect(plan.inserts).toEqual([])
    expect(plan.deletes).toEqual([])
    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-09-01', before: ['p-bi'], after: [] },
    ])
  })

  it('5. a stored row ending exactly at from is extended, not doubled', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2025-01-01', '2026-03-01')]
    const desired = [seg(PAY, 'p-bi', 'rule', '2026-03-01', null)]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-03-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's1', validTo: null }])
    expect(plan.inserts).toEqual([])
    expect(plan.deletes).toEqual([])
    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-03-01', before: [], after: ['p-bi'] },
    ])
  })

  it('6. backdated correction from 1 Jul: rows from 1 Jul rewritten, earlier rows untouched', () => {
    const stored = [
      row('s-old', PAY, 'p-month', 'rule', '2023-03-01', '2024-01-01'),
      row('s-pre', PAY, 'p-semi', 'rule', '2024-01-01', '2026-07-01'),
      row('s-tx', PAY, 'p-bi', 'rule', '2026-07-01', null),
      row('s-htx', HOL, 'h-tx', 'rule', '2026-07-01', null),
    ]
    const desired = [
      seg(PAY, 'p-ca', 'rule', '2026-07-01', null),
      seg(HOL, 'h-ca', 'rule', '2026-07-01', null),
    ]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-07-01', today: '2026-12-06' }),
    )

    expect(plan.deletes).toEqual(['s-htx', 's-tx'])
    expect(plan.updates).toEqual([])
    expect(plan.inserts.map(outline)).toEqual([
      { categoryId: HOL, policyId: 'h-ca', source: 'rule', validFrom: '2026-07-01', validTo: null },
      { categoryId: PAY, policyId: 'p-ca', source: 'rule', validFrom: '2026-07-01', validTo: null },
    ])
    expect(plan.changes).toEqual([
      { categoryId: HOL, effectiveDate: '2026-07-01', before: ['h-tx'], after: ['h-ca'] },
      { categoryId: PAY, effectiveDate: '2026-07-01', before: ['p-bi'], after: ['p-ca'] },
    ])
  })

  it('6b. a correction from inside a stored row cuts it at from', () => {
    const stored = [row('s-tx', PAY, 'p-bi', 'rule', '2026-05-01', null)]
    const desired = [seg(PAY, 'p-ca', 'rule', '2026-07-01', null)]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-07-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's-tx', validTo: '2026-07-01' }])
    expect(plan.deletes).toEqual([])
    expect(plan.inserts.map(outline)).toEqual([
      { categoryId: PAY, policyId: 'p-ca', source: 'rule', validFrom: '2026-07-01', validTo: null },
    ])
    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-07-01', before: ['p-bi'], after: ['p-ca'] },
    ])
  })

  it('7a. reason-only difference on a continued row: one reason update, no change row', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2026-01-01', null, 'old')]
    const desired = [seg(PAY, 'p-bi', 'rule', '2026-02-01', null, 'new')]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-02-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's1', reason: desired[0]?.reason }])
    expect(plan.updates[0]).not.toHaveProperty('validTo')
    expect(plan.inserts).toEqual([])
    expect(plan.deletes).toEqual([])
    expect(plan.changes).toEqual([])
  })

  it('7b. reason-only difference on a row starting at from: one reason update, no change row', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2026-03-01', null, 'old')]
    const desired = [seg(PAY, 'p-bi', 'rule', '2026-03-01', null, 'new')]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-03-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's1', reason: desired[0]?.reason }])
    expect(plan.inserts).toEqual([])
    expect(plan.deletes).toEqual([])
    expect(plan.changes).toEqual([])
  })

  it('7c. a continued row with a new end and a new reason: one update carrying both', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2026-01-01', null, 'old')]
    const desired = [seg(PAY, 'p-bi', 'rule', '2026-02-01', '2026-10-01', 'new')]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-02-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's1', validTo: '2026-10-01', reason: desired[0]?.reason }])
    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-10-01', before: ['p-bi'], after: [] },
    ])
  })

  it('8. source change for the same policy: cut and insert, no change row', () => {
    const stored = [row('s1', PAY, 'p-month', 'rule', '2025-01-01', null)]
    const desired = [seg(PAY, 'p-month', 'override', '2026-06-01', null)]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-06-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's1', validTo: '2026-06-01' }])
    expect(plan.inserts.map(outline)).toEqual([
      {
        categoryId: PAY,
        policyId: 'p-month',
        source: 'override',
        validFrom: '2026-06-01',
        validTo: null,
      },
    ])
    expect(plan.deletes).toEqual([])
    expect(plan.changes).toEqual([])
  })

  it('9. offboarding: open rows closed at the end, change rows with after []', () => {
    const stored = [
      row('s-pay', PAY, 'p-bi', 'rule', '2024-01-01', null),
      row('s-app', APPS, 'a-slack', 'rule', '2024-01-01', null),
    ]
    const desired = [
      seg(PAY, 'p-bi', 'rule', '2026-10-01', '2026-11-15'),
      seg(APPS, 'a-slack', 'rule', '2026-10-01', '2026-11-15'),
    ]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-10-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([
      { id: 's-app', validTo: '2026-11-15' },
      { id: 's-pay', validTo: '2026-11-15' },
    ])
    expect(plan.inserts).toEqual([])
    expect(plan.deletes).toEqual([])
    expect(plan.changes).toEqual([
      { categoryId: APPS, effectiveDate: '2026-11-15', before: ['a-slack'], after: [] },
      { categoryId: PAY, effectiveDate: '2026-11-15', before: ['p-bi'], after: [] },
    ])
  })

  it('10. many category: the staying row is untouched, the change row lists full sets', () => {
    const stored = [row('s-z', APPS, 'pol-z', 'rule', '2025-01-01', null)]
    const desired = [
      seg(APPS, 'pol-z', 'rule', '2026-04-01', null),
      seg(APPS, 'pol-a', 'rule', '2026-04-01', null),
    ]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-04-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([])
    expect(plan.deletes).toEqual([])
    expect(plan.inserts.map(outline)).toEqual([
      {
        categoryId: APPS,
        policyId: 'pol-a',
        source: 'rule',
        validFrom: '2026-04-01',
        validTo: null,
      },
    ])
    expect(plan.changes).toEqual([
      {
        categoryId: APPS,
        effectiveDate: '2026-04-01',
        before: ['pol-z'],
        after: ['pol-a', 'pol-z'],
      },
    ])
  })

  it('11. refuses a from after today', () => {
    expect(() =>
      planEmployeeWrites({ stored: [], desired: [], from: '2026-12-07', today: '2026-12-06' }),
    ).toThrow(/after today/)
  })

  it('11b. refuses a desired segment that starts after today', () => {
    expect(() =>
      planEmployeeWrites({
        stored: [],
        desired: [seg(PAY, 'p-bi', 'rule', '2027-01-01', null)],
        from: '2026-12-06',
        today: '2026-12-06',
      }),
    ).toThrow(/after today/)
  })

  it('12. a stored row from after from: kept when produced, end fixed, deleted when not', () => {
    const stored = [
      row('s-keep', VAC, 'v15', 'rule', '2026-02-01', null),
      row('s-gone', APPS, 'a-figma', 'rule', '2026-05-01', null),
    ]
    const desired = [seg(VAC, 'v15', 'rule', '2026-02-01', '2026-08-01')]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-01-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's-keep', validTo: '2026-08-01' }])
    expect(plan.deletes).toEqual(['s-gone'])
    expect(plan.inserts).toEqual([])
    expect(plan.changes).toEqual([
      { categoryId: APPS, effectiveDate: '2026-05-01', before: ['a-figma'], after: [] },
      { categoryId: VAC, effectiveDate: '2026-08-01', before: ['v15'], after: [] },
    ])
  })

  it('13a. one change row per run of equal (before, after) pairs, even across a split', () => {
    const stored = [
      row('s-rule', PAY, 'p-month', 'rule', '2026-01-01', '2026-06-01'),
      row('s-pin', PAY, 'p-month', 'override', '2026-06-01', null),
    ]
    const desired = [seg(PAY, 'p-bi', 'rule', '2026-01-01', null)]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-01-01', today: '2026-12-06' }),
    )

    expect(plan.deletes).toEqual(['s-pin', 's-rule'])
    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-01-01', before: ['p-month'], after: ['p-bi'] },
    ])
  })

  it('13b. a new change row where the (before, after) pair changes', () => {
    const stored = [
      row('s-a', PAY, 'p-a', 'rule', '2026-01-01', '2026-06-01'),
      row('s-b', PAY, 'p-b', 'rule', '2026-06-01', null),
    ]
    const desired = [seg(PAY, 'p-c', 'rule', '2026-01-01', null)]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-01-01', today: '2026-12-06' }),
    )

    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-01-01', before: ['p-a'], after: ['p-c'] },
      { categoryId: PAY, effectiveDate: '2026-06-01', before: ['p-b'], after: ['p-c'] },
    ])
  })

  it('13c. a difference that ends: no change row where old and new agree again', () => {
    const stored = [row('s-a', PAY, 'p-a', 'rule', '2026-01-01', null)]
    const desired = [
      seg(PAY, 'p-b', 'rule', '2026-01-01', '2026-06-01'),
      seg(PAY, 'p-a', 'rule', '2026-06-01', null),
    ]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-01-01', today: '2026-12-06' }),
    )

    expect(plan.deletes).toEqual(['s-a'])
    expect(plan.inserts.map(outline)).toEqual([
      { categoryId: PAY, policyId: 'p-a', source: 'rule', validFrom: '2026-06-01', validTo: null },
      {
        categoryId: PAY,
        policyId: 'p-b',
        source: 'rule',
        validFrom: '2026-01-01',
        validTo: '2026-06-01',
      },
    ])
    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-01-01', before: ['p-a'], after: ['p-b'] },
    ])
  })

  it('14. change rows never fall after today, even where stored rows differ later', () => {
    const stored = [row('s-a', PAY, 'p-a', 'rule', '2026-01-01', null)]
    const desired = [
      seg(PAY, 'p-a', 'rule', '2026-01-01', '2026-12-06'),
      seg(PAY, 'p-b', 'rule', '2026-12-06', null),
    ]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-01-01', today: '2026-12-06' }),
    )

    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-12-06', before: ['p-a'], after: ['p-b'] },
    ])
    expect(plan.changes.every((change) => change.effectiveDate <= '2026-12-06')).toBe(true)
  })

  it('16. a closed stored row that still reaches past from is cut at from too', () => {
    const stored = [row('s-a', PAY, 'p-a', 'rule', '2026-01-01', '2026-09-01')]
    const desired = [seg(PAY, 'p-b', 'rule', '2026-05-01', null)]
    const plan = normalized(
      planAndRepeat({ stored, desired, from: '2026-05-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's-a', validTo: '2026-05-01' }])
    expect(plan.changes).toEqual([
      { categoryId: PAY, effectiveDate: '2026-05-01', before: ['p-a'], after: ['p-b'] },
      { categoryId: PAY, effectiveDate: '2026-09-01', before: [], after: ['p-b'] },
    ])
  })

  it('17. an undefined key in the new reason equals its absence in the stored jsonb', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2026-01-01', null)]
    const segment = seg(PAY, 'p-bi', 'rule', '2026-02-01', null)
    const desired = [{ ...segment, reason: { ...segment.reason, decidedAt: undefined } }]
    const plan = planAndRepeat({ stored, desired, from: '2026-02-01', today: '2026-12-06' })

    expect(isEmptyPlan(plan)).toBe(true)
  })

  it('18. a stored end after today (legacy data) never yields a change row after today', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2026-01-01', '2027-02-01')]
    const desired = [seg(PAY, 'p-bi', 'rule', '2026-03-01', null)]
    const plan = normalized(
      planEmployeeWrites({ stored, desired, from: '2026-03-01', today: '2026-12-06' }),
    )

    expect(plan.updates).toEqual([{ id: 's1', validTo: null }])
    expect(plan.changes).toEqual([])
  })

  it('15. never mutates its input', () => {
    const stored = [row('s1', PAY, 'p-bi', 'rule', '2025-01-01', null)]
    const desired = [seg(PAY, 'p-ca', 'rule', '2026-03-01', null)]
    const input: PlanInput = { stored, desired, from: '2026-03-01', today: '2026-12-06' }
    const snapshot = structuredClone(input)

    planEmployeeWrites(input)

    expect(input).toEqual(snapshot)
  })
})
