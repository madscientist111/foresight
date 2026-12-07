import { describe, expect, it } from 'vitest'
import type { Segment } from '../../src/derive/types.js'
import { refreshOpenReasons } from '../../src/recompute/plan.js'
import type { CategoryDecision } from '../../src/resolver/types.js'

const PAY = 'cat-pay'

type Source = Segment['source']

// `tag` marks which resolved date produced the decision, so a stale reason is distinguishable.
const decision = (
  categoryId: string,
  policyId: string,
  source: Source,
  tag: string,
): CategoryDecision => ({
  categoryId,
  outcome: source === 'override' ? 'pinned' : source === 'default' ? 'default' : 'picked',
  policies: [{ policyId, source, ruleVersionIds: [tag] }],
  winnerIsArbitrary: false,
  candidates: [],
  blocked: [],
})

const segment = (
  categoryId: string,
  policyId: string,
  source: Source,
  validFrom: string,
  validTo: string | null,
  tag: string,
): Segment => ({
  categoryId,
  policyId,
  source,
  validFrom,
  validTo,
  reason: decision(categoryId, policyId, source, tag),
})

describe('refreshOpenReasons', () => {
  it('gives an open segment the decision that explains today', () => {
    const open = segment(PAY, 'p-bi', 'rule', '2025-01-01', null, 'january')
    const today = decision(PAY, 'p-bi', 'rule', 'today')

    expect(refreshOpenReasons([open], [today])).toEqual([{ ...open, reason: today }])
  })

  it('leaves a closed segment alone, even when the policy still resolves today', () => {
    const closed = segment(PAY, 'p-bi', 'rule', '2025-01-01', '2026-06-01', 'january')
    const today = decision(PAY, 'p-bi', 'rule', 'today')

    expect(refreshOpenReasons([closed], [today])).toEqual([closed])
  })

  it('leaves an open segment alone when today no longer holds its policy from that source', () => {
    const open = segment(PAY, 'p-month', 'rule', '2025-01-01', null, 'january')
    const today = decision(PAY, 'p-bi', 'override', 'today')

    expect(refreshOpenReasons([open], [today])).toEqual([open])
  })
})
