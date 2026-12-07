import { describe, expect, it } from 'vitest'
import { DRAFT_VERSION_ID, NEW_RULE_ID, withDraftRule } from '../../src/derive/draft.js'
import type { DraftVersion, RuleEdit } from '../../src/derive/draft.js'
import type { RuleVersion } from '../../src/resolver/types.js'
import { companyContext, cond, gives, include, rule } from '../helpers/resolver-builders.js'

// The pieces and the draft version as [ruleId, ruleVersionId, validFrom, validTo], which is all a
// caller can see of a rule's history after an edit.
const outline = (versions: readonly RuleVersion[]) =>
  versions.map((version) => [
    version.ruleId,
    version.ruleVersionId,
    version.validFrom,
    version.validTo,
  ])

const byVersionId = (versions: readonly RuleVersion[]): Map<string, RuleVersion> =>
  new Map(versions.map((version) => [version.ruleVersionId, version]))

const draftOf = (o: Partial<DraftVersion> = {}): DraftVersion => ({
  validFrom: '2026-03-01',
  validTo: null,
  priority: null,
  policies: gives('pay', 'p-semi'),
  groups: [include(cond('country', 'is', 'US'))],
  ...o,
})

const versionEdit = (
  o: { ruleId?: string; ruleName?: string; draft?: DraftVersion } = {},
): RuleEdit => ({
  kind: 'version',
  ruleId: o.ruleId ?? 'r-1',
  ruleName: o.ruleName ?? 'US pay rule, v2',
  draft: o.draft ?? draftOf(),
})

// One rule with a single open version from 2020, and a second rule that no edit touches.
const baseContext = () =>
  companyContext({
    categories: [{ id: 'pay', key: 'pay', cardinality: 'one' }],
    defaults: [
      { categoryId: 'pay', policyId: 'p-monthly', validFrom: '2020-01-01', validTo: null },
    ],
    ruleVersions: [
      rule({
        ruleId: 'r-1',
        ruleVersionId: 'rv-1',
        ruleName: 'US pay rule',
        validFrom: '2020-01-01',
        validTo: null,
        policies: gives('pay', 'p-monthly'),
        groups: [include(cond('country', 'is', 'US'))],
      }),
      rule({
        ruleId: 'r-2',
        ruleVersionId: 'rv-2',
        ruleName: 'CA bonus',
        validFrom: '2019-01-01',
        validTo: null,
        policies: gives('pay', 'p-ca'),
        groups: [include(cond('state', 'is', 'CA'))],
      }),
    ],
  })

describe('withDraftRule', () => {
  it('keeps the days before a new version as a head piece and appends the draft', () => {
    const ctx = baseContext()
    const before = structuredClone(ctx)

    const result = withDraftRule(ctx, versionEdit())

    expect(outline(result.ruleVersions)).toEqual([
      ['r-2', 'rv-2', '2019-01-01', null],
      ['r-1', 'rv-1:head', '2020-01-01', '2026-03-01'],
      ['r-1', DRAFT_VERSION_ID, '2026-03-01', null],
    ])

    const versions = byVersionId(result.ruleVersions)
    expect(versions.get(DRAFT_VERSION_ID)).toMatchObject({
      ruleId: 'r-1',
      ruleVersionId: 'draft',
      ruleName: 'US pay rule, v2',
      version: 2,
      validFrom: '2026-03-01',
      validTo: null,
      priority: null,
      policies: [{ policyId: 'p-semi', categoryId: 'pay' }],
      groups: [include(cond('country', 'is', 'US'))],
    })
    expect(versions.get('rv-1:head')).toMatchObject({
      ruleId: 'r-1',
      ruleName: 'US pay rule',
      version: 1,
      policies: [{ policyId: 'p-monthly', categoryId: 'pay' }],
    })

    expect(result.categories).toEqual(ctx.categories)
    expect(result.defaults).toEqual(ctx.defaults)
    expect(ctx).toEqual(before)
  })

  it('keeps the days after a closed version as a tail piece', () => {
    const ctx = baseContext()

    const result = withDraftRule(
      ctx,
      versionEdit({ draft: draftOf({ validFrom: '2026-03-01', validTo: '2026-06-01' }) }),
    )

    expect(outline(result.ruleVersions)).toEqual([
      ['r-2', 'rv-2', '2019-01-01', null],
      ['r-1', 'rv-1:head', '2020-01-01', '2026-03-01'],
      ['r-1', 'rv-1:tail', '2026-06-01', null],
      ['r-1', DRAFT_VERSION_ID, '2026-03-01', '2026-06-01'],
    ])
    expect(byVersionId(result.ruleVersions).get(DRAFT_VERSION_ID)).toMatchObject({
      validFrom: '2026-03-01',
      validTo: '2026-06-01',
    })
  })

  it('gives a rule that does not exist yet its first version', () => {
    const ctx = baseContext()

    const result = withDraftRule(ctx, versionEdit({ ruleId: NEW_RULE_ID, ruleName: 'New US rule' }))

    expect(outline(result.ruleVersions)).toEqual([
      ['r-1', 'rv-1', '2020-01-01', null],
      ['r-2', 'rv-2', '2019-01-01', null],
      [NEW_RULE_ID, DRAFT_VERSION_ID, '2026-03-01', null],
    ])
    expect(byVersionId(result.ruleVersions).get(DRAFT_VERSION_ID)).toMatchObject({
      ruleId: NEW_RULE_ID,
      version: 1,
      ruleName: 'New US rule',
    })
  })

  it('ends a rule by keeping a head piece and dropping versions that start after the end', () => {
    const ctx = companyContext({
      categories: [{ id: 'pay', key: 'pay', cardinality: 'one' }],
      defaults: [],
      ruleVersions: [
        rule({
          ruleId: 'r-1',
          ruleVersionId: 'rv-1',
          ruleName: 'US pay rule',
          validFrom: '2020-01-01',
          validTo: '2027-06-01',
          policies: gives('pay', 'p-monthly'),
          groups: [include(cond('country', 'is', 'US'))],
        }),
        rule({
          ruleId: 'r-1',
          ruleVersionId: 'rv-2',
          ruleName: 'US pay rule',
          version: 2,
          validFrom: '2027-06-01',
          validTo: null,
          policies: gives('pay', 'p-semi'),
          groups: [include(cond('country', 'is', 'US'))],
        }),
      ],
    })

    const result = withDraftRule(ctx, { kind: 'end', ruleId: 'r-1', validTo: '2026-12-31' })

    expect(outline(result.ruleVersions)).toEqual([['r-1', 'rv-1:head', '2020-01-01', '2026-12-31']])
  })
})
