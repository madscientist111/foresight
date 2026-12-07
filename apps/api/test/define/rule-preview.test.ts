import { describe, expect, it } from 'vitest'
import { NEW_RULE_ID } from '../../src/derive/draft.js'
import type { DraftVersion, RuleEdit } from '../../src/derive/draft.js'
import type { CompanyContext, TimelineVersion } from '../../src/derive/types.js'
import type { FingerprintRow } from '../../src/define/fingerprint.js'
import { computeRulePreview, firstTie } from '../../src/define/rule-preview.js'
import type { PreviewEmployee, RulePreviewInput } from '../../src/define/rule-preview.js'
import type { IsoDate } from '../../src/lib/dates.js'
import type { RuleVersion } from '../../src/resolver/types.js'
import {
  companyContext,
  cond,
  gives,
  include,
  rule,
  timeline,
  version,
} from '../helpers/resolver-builders.js'

const TODAY = '2026-12-06'
const ROW_TIME = '2026-01-01T00:00:00.000Z'

const draftOf = (o: Partial<DraftVersion> = {}): DraftVersion => ({
  validFrom: '2026-01-01',
  validTo: null,
  priority: null,
  policies: gives('pay', 'p-new'),
  groups: [include(cond('country', 'is', 'US'))],
  ...o,
})

const versionEdit = (
  o: { ruleId?: string; ruleName?: string; draft?: Partial<DraftVersion> } = {},
): RuleEdit => ({
  kind: 'version',
  ruleId: o.ruleId ?? 'r-x',
  ruleName: o.ruleName ?? 'Draft rule',
  draft: draftOf(o.draft),
})

const endEdit = (ruleId: string, validTo: IsoDate): RuleEdit => ({ kind: 'end', ruleId, validTo })

const employee = (employeeId: string, o: Partial<TimelineVersion> = {}): PreviewEmployee => ({
  timeline: timeline({
    employeeId,
    versions: [version({ ...o, employeeId, versionId: `ev-${employeeId}` })],
  }),
  versionRows: [
    {
      table: 'employee_versions',
      id: `ev-${employeeId}`,
      recordedAt: ROW_TIME,
      supersededAt: null,
    },
  ],
})

const ruleRows = (ctx: CompanyContext): (FingerprintRow & { ruleId: string })[] =>
  ctx.ruleVersions.map((ruleVersion) => ({
    table: 'rule_versions',
    id: ruleVersion.ruleVersionId,
    ruleId: ruleVersion.ruleId,
    recordedAt: ROW_TIME,
    supersededAt: null,
  }))

const previewInput = (o: {
  ctx: CompanyContext
  edit: RuleEdit
  employees: readonly PreviewEmployee[]
  ruleVersionRows?: (FingerprintRow & { ruleId: string })[]
}): RulePreviewInput => ({
  ctx: o.ctx,
  edit: o.edit,
  employees: [...o.employees],
  ruleVersionRows: o.ruleVersionRows ?? ruleRows(o.ctx),
  today: TODAY,
})

// One "pay" category with a default, so a rule that stops matching falls back to a known policy.
const payContext = (ruleVersions: readonly RuleVersion[] = []): CompanyContext =>
  companyContext({
    categories: [{ id: 'pay', key: 'pay', cardinality: 'one' }],
    defaults: [
      { categoryId: 'pay', policyId: 'p-default', validFrom: '2020-01-01', validTo: null },
    ],
    ruleVersions: [...ruleVersions],
  })

const usRule = (o: Partial<RuleVersion> = {}): RuleVersion =>
  rule({
    ruleId: 'r-x',
    ruleVersionId: 'rv-x',
    ruleName: 'US rule',
    validFrom: '2026-01-01',
    validTo: null,
    policies: gives('pay', 'p-a'),
    groups: [include(cond('country', 'is', 'US'))],
    ...o,
  })

describe('computeRulePreview', () => {
  it('counts only employees employed on the evaluated date that the draft matches', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext(),
        edit: versionEdit({ ruleId: NEW_RULE_ID }),
        employees: [
          employee('emp-us'),
          employee('emp-gb', { country: 'GB' }),
          employee('emp-hired-later', { validFrom: '2027-06-01' }),
        ],
      }),
    )

    expect(result.evaluatedOn).toBe(TODAY)
    expect(result.matchCount).toBe(1)
  })

  it('reports the policy the draft gives instead of the default, for the matched employee only', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext(),
        edit: versionEdit({ ruleId: NEW_RULE_ID }),
        employees: [employee('emp-us'), employee('emp-gb', { country: 'GB' })],
      }),
    )

    expect(result.changes).toEqual([
      {
        employeeId: 'emp-us',
        categoryId: 'pay',
        fromPolicyIds: ['p-default'],
        toPolicyIds: ['p-new'],
      },
    ])
  })

  it('ties with a rule of equal specificity, priority and start date that gives another policy', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: versionEdit({ ruleId: NEW_RULE_ID }),
        employees: [
          employee('emp-us-1'),
          employee('emp-us-2'),
          employee('emp-gb', { country: 'GB' }),
        ],
      }),
    )

    expect(result.overlaps).toEqual([
      { ruleId: 'r-x', ruleName: 'US rule', outcome: 'tie', count: 2 },
    ])
    expect(firstTie(result.overlaps)).toEqual({
      ruleId: 'r-x',
      ruleName: 'US rule',
      outcome: 'tie',
      count: 2,
    })
  })

  it('wins against the same rule once the draft has a priority', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: versionEdit({ ruleId: NEW_RULE_ID, draft: { priority: 1 } }),
        employees: [employee('emp-us-1'), employee('emp-us-2')],
      }),
    )

    expect(result.overlaps).toEqual([
      { ruleId: 'r-x', ruleName: 'US rule', outcome: 'wins', count: 2 },
    ])
    expect(firstTie(result.overlaps)).toBeUndefined()
  })

  it('reports no overlap when the two rules cover no employee in common', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: versionEdit({
          ruleId: NEW_RULE_ID,
          draft: { groups: [include(cond('country', 'is', 'GB'))] },
        }),
        employees: [employee('emp-us'), employee('emp-gb', { country: 'GB' })],
      }),
    )

    expect(result.overlaps).toEqual([])
  })

  it('wins on specificity', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: versionEdit({
          ruleId: NEW_RULE_ID,
          draft: {
            groups: [include(cond('country', 'is', 'US'), cond('state', 'is', 'CA'))],
          },
        }),
        employees: [employee('emp-ca'), employee('emp-tx', { state: 'TX' })],
      }),
    )

    expect(result.overlaps).toEqual([
      { ruleId: 'r-x', ruleName: 'US rule', outcome: 'wins', count: 1 },
    ])
  })

  it('loses to a rule that has a priority of its own', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule({ priority: 1 })]),
        edit: versionEdit({ ruleId: NEW_RULE_ID }),
        employees: [employee('emp-us')],
      }),
    )

    expect(result.overlaps).toEqual([
      { ruleId: 'r-x', ruleName: 'US rule', outcome: 'loses', count: 1 },
    ])
  })

  it('reads the edited rule rows, the matched employee rows and the overlapping rule row, once each', () => {
    const ctx = payContext([
      usRule({ ruleVersionId: 'rv-x1', validFrom: '2020-01-01', validTo: '2026-06-01' }),
      usRule({ ruleVersionId: 'rv-x2', version: 2, validFrom: '2026-06-01', validTo: null }),
      rule({
        ruleId: 'r-y',
        ruleVersionId: 'rv-y',
        ruleName: 'Legacy US rule',
        validFrom: '2020-01-01',
        validTo: null,
        policies: gives('pay', 'p-b'),
        groups: [include(cond('country', 'is', 'US'))],
      }),
    ])

    const result = computeRulePreview(
      previewInput({
        ctx,
        edit: versionEdit({ ruleId: 'r-x' }),
        employees: [employee('emp-us'), employee('emp-gb', { country: 'GB' })],
      }),
    )

    const ids = result.rowsRead.map((row) => row.id)

    expect(ids.toSorted()).toEqual(['ev-emp-us', 'rv-x1', 'rv-x2', 'rv-y'])
    expect(new Set(ids).size).toBe(ids.length)
    expect(result.overlaps).toEqual([
      { ruleId: 'r-y', ruleName: 'Legacy US rule', outcome: 'loses', count: 1 },
    ])
  })

  it('warns that a version starting later applies from its own date', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: versionEdit({ ruleId: 'r-x', draft: { validFrom: '2027-01-01' } }),
        employees: [employee('emp-us')],
      }),
    )

    expect(result.evaluatedOn).toBe('2027-01-01')
    expect(result.matchCount).toBe(1)
    expect(result.warnings).toEqual(['Applies from 2027-01-01; nothing changes today.'])
  })

  it('warns that a version starting in the past rewrites assignments', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: versionEdit({ ruleId: 'r-x', draft: { validFrom: '2026-01-01' } }),
        employees: [employee('emp-us')],
      }),
    )

    expect(result.warnings).toEqual(['Rewrites assignments from 2026-01-01.'])
  })

  it('warns when the draft matches nobody on the evaluated date', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: versionEdit({
          ruleId: NEW_RULE_ID,
          draft: { groups: [include(cond('country', 'is', 'GB'))] },
        }),
        employees: [employee('emp-us')],
      }),
    )

    expect(result.warnings).toContain(`Matches nobody on ${TODAY}.`)
  })

  it('warns when the priority never decides anything', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext(),
        edit: versionEdit({ ruleId: NEW_RULE_ID, draft: { priority: 5 } }),
        employees: [employee('emp-us')],
      }),
    )

    expect(result.warnings).toContain(
      'Priority 5 never decides anything: no other rule of equal specificity gives a policy in the same category.',
    )
  })

  it('stays quiet about the priority when a rule of equal specificity exists', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: versionEdit({ ruleId: NEW_RULE_ID, draft: { priority: 5 } }),
        employees: [employee('emp-us')],
      }),
    )

    expect(result.overlaps.map((overlap) => overlap.outcome)).toEqual(['wins'])
    expect(result.warnings.filter((warning) => warning.startsWith('Priority 5'))).toEqual([])
  })

  it('ends a rule on today: matched employees fall back to the default', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: endEdit('r-x', '2026-06-01'),
        employees: [employee('emp-us')],
      }),
    )

    expect(result.evaluatedOn).toBe(TODAY)
    expect(result.matchCount).toBe(0)
    expect(result.changes).toEqual([
      {
        employeeId: 'emp-us',
        categoryId: 'pay',
        fromPolicyIds: ['p-a'],
        toPolicyIds: ['p-default'],
      },
    ])
    expect(result.warnings).toEqual(['Rewrites assignments from 2026-06-01.'])
  })

  it('previews a future end on the end date itself', () => {
    const result = computeRulePreview(
      previewInput({
        ctx: payContext([usRule()]),
        edit: endEdit('r-x', '2027-01-01'),
        employees: [employee('emp-us')],
      }),
    )

    expect(result.evaluatedOn).toBe('2027-01-01')
    expect(result.matchCount).toBe(0)
    expect(result.changes).toEqual([
      {
        employeeId: 'emp-us',
        categoryId: 'pay',
        fromPolicyIds: ['p-a'],
        toPolicyIds: ['p-default'],
      },
    ])
    expect(result.warnings).toEqual(['Applies from 2027-01-01; nothing changes today.'])
  })
})
