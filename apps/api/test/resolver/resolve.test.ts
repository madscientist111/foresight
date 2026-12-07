import { describe, expect, it } from 'vitest'
import { compareCandidates, resolve } from '../../src/resolver/resolve.js'
import type {
  Candidate,
  CategoryDecision,
  ResolveInput,
  RuleVersion,
} from '../../src/resolver/types.js'
import {
  block,
  category,
  cond,
  employee,
  exclude,
  gives,
  include,
  input,
  pin,
  rule,
  shuffled,
} from '../helpers/resolver-builders.js'

// noUncheckedIndexedAccess is on, so these narrow explicitly instead of asserting with `!`.
const only = <T>(xs: readonly T[]): T => {
  expect(xs).toHaveLength(1)
  const [value] = xs
  if (value === undefined) throw new Error('expected exactly one element')
  return value
}

const first = <T>(xs: readonly T[]): T => {
  const [value] = xs
  if (value === undefined) throw new Error('expected at least one element')
  return value
}

const decisionFor = (
  decisions: readonly CategoryDecision[],
  categoryId: string,
): CategoryDecision => {
  const found = decisions.find((decision) => decision.categoryId === categoryId)
  if (found === undefined) throw new Error(`no decision for ${categoryId}`)
  return found
}

// The candidate fields a picking test cares about; the matching checks are match.test.ts territory.
const rankRow = (candidate: Candidate) => ({
  ruleId: candidate.ruleId,
  ruleName: candidate.ruleName,
  ruleVersionId: candidate.ruleVersionId,
  policyId: candidate.policyId,
  specificity: candidate.specificity,
  priority: candidate.priority,
  validFrom: candidate.validFrom,
  lostAt: candidate.lostAt,
})

// A rule that gives one app to every US employee.
const appRule = (ruleId: string, ruleName: string, policyId: string): RuleVersion =>
  rule({
    ruleId,
    ruleName,
    policies: gives('apps', policyId),
    groups: [include(cond('country', 'is', 'US'))],
  })

// A candidate for compareCandidates, which only ranks the fields below.
const candidate = (o: Partial<Candidate> & { ruleId: string }): Candidate => ({
  ruleId: o.ruleId,
  ruleName: o.ruleName ?? o.ruleId,
  ruleVersionId: o.ruleVersionId ?? `${o.ruleId}-v1`,
  policyId: o.policyId ?? 'semi-monthly',
  specificity: o.specificity ?? 1,
  priority: o.priority ?? null,
  validFrom: o.validFrom ?? '2025-01-01',
  checks: [],
})

describe('resolve: the most specific matching rule wins (R1)', () => {
  const priya = employee({
    employeeId: 'emp-priya',
    country: 'US',
    state: 'CA',
    payType: 'salaried',
  })

  const californiaSemiMonthly = rule({
    ruleId: 'r-ca',
    ruleName: 'California semi-monthly',
    validFrom: '2025-01-01',
    policies: gives('pay-schedule', 'semi-monthly'),
    groups: [
      include(
        cond('country', 'is', 'US'),
        cond('state', 'is', 'CA'),
        cond('pay_type', 'is', 'salaried'),
      ),
    ],
  })

  const usBiWeekly = rule({
    ruleId: 'r-us',
    ruleName: 'US bi-weekly',
    validFrom: '2024-01-01',
    priority: 10,
    policies: gives('pay-schedule', 'bi-weekly'),
    groups: [include(cond('country', 'is', 'US'))],
  })

  const contractorMonthly = rule({
    ruleId: 'r-contractor',
    ruleName: 'Contractor monthly',
    validFrom: '2024-01-01',
    policies: gives('pay-schedule', 'monthly'),
    groups: [include(cond('employment_type', 'is', 'contractor'))],
  })

  it('picks semi-monthly for Priya, ranks the US rule below it and drops the contractor rule (R1)', () => {
    const decisions = resolve(
      input({
        date: '2026-12-06',
        employee: priya,
        categories: [category('pay-schedule', 'one')],
        rules: [californiaSemiMonthly, usBiWeekly, contractorMonthly],
      }),
    )

    const decision = only(decisions)

    expect(decision.categoryId).toBe('pay-schedule')
    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'semi-monthly', source: 'rule', ruleVersionIds: ['r-ca-v1'] },
    ])
    expect(decision.decidedAt).toBe('specificity')
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.blocked).toEqual([])
    expect(decision.candidates.map(rankRow)).toEqual([
      {
        ruleId: 'r-ca',
        ruleName: 'California semi-monthly',
        ruleVersionId: 'r-ca-v1',
        policyId: 'semi-monthly',
        specificity: 3,
        priority: null,
        validFrom: '2025-01-01',
        lostAt: undefined,
      },
      {
        ruleId: 'r-us',
        ruleName: 'US bi-weekly',
        ruleVersionId: 'r-us-v1',
        policyId: 'bi-weekly',
        specificity: 1,
        priority: 10,
        validFrom: '2024-01-01',
        lostAt: 'specificity',
      },
    ])

    const winner = first(decision.candidates)
    expect(winner.checks).toHaveLength(3)
    expect(winner.checks.map((check) => check.field)).toEqual(['country', 'state', 'pay_type'])
    expect(winner.checks.every((check) => check.passed)).toBe(true)
  })
})

describe('resolve: tie-breaks between matching rules (R3)', () => {
  const paySchedule = [category('pay-schedule', 'one')]

  it('prefers the earlier validFrom when specificity and priority tie, even though the other rule id is smaller (R3)', () => {
    const decisions = resolve(
      input({
        categories: paySchedule,
        rules: [
          rule({
            ruleId: 'r-z',
            ruleName: 'Bi-weekly from June',
            validFrom: '2024-06-01',
            policies: gives('pay-schedule', 'bi-weekly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
          rule({
            ruleId: 'r-a',
            ruleName: 'Monthly from January',
            validFrom: '2025-01-01',
            policies: gives('pay-schedule', 'monthly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'bi-weekly', source: 'rule', ruleVersionIds: ['r-z-v1'] },
    ])
    expect(decision.decidedAt).toBe('effective_date')
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.candidates.map((c) => [c.ruleId, c.specificity, c.lostAt])).toEqual([
      ['r-z', 1, undefined],
      ['r-a', 1, 'effective_date'],
    ])
  })

  it.each([
    { given: 'priority 5 ahead of priority 20', winnerPriority: 5, loserPriority: 20 },
    { given: 'a priority number ahead of no priority', winnerPriority: 12, loserPriority: null },
  ])('prefers $given, before validFrom and rule id (R3)', ({ winnerPriority, loserPriority }) => {
    const decisions = resolve(
      input({
        categories: paySchedule,
        rules: [
          // The loser has the earlier validFrom and the smaller rule id: only priority separates them.
          rule({
            ruleId: 'r-a',
            ruleName: 'Bi-weekly preferred',
            validFrom: '2024-01-01',
            priority: loserPriority,
            policies: gives('pay-schedule', 'bi-weekly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
          rule({
            ruleId: 'r-z',
            ruleName: 'Semi-monthly preferred',
            validFrom: '2025-01-01',
            priority: winnerPriority,
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'semi-monthly', source: 'rule', ruleVersionIds: ['r-z-v1'] },
    ])
    expect(decision.decidedAt).toBe('priority')
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.candidates.map((c) => [c.ruleId, c.priority, c.lostAt])).toEqual([
      ['r-z', winnerPriority, undefined],
      ['r-a', loserPriority, 'priority'],
    ])
  })

  it('prefers two matching conditions over a lower priority number (R3)', () => {
    const decisions = resolve(
      input({
        categories: paySchedule,
        rules: [
          // The US rule would win on priority, validFrom and rule id; specificity is the only thing that saves California.
          rule({
            ruleId: 'r-a-us',
            ruleName: 'US bi-weekly',
            validFrom: '2024-01-01',
            priority: 1,
            policies: gives('pay-schedule', 'bi-weekly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
          rule({
            ruleId: 'r-b-ca',
            ruleName: 'California semi-monthly',
            validFrom: '2025-01-01',
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'), cond('state', 'is', 'CA'))],
          }),
        ],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'semi-monthly', source: 'rule', ruleVersionIds: ['r-b-ca-v1'] },
    ])
    expect(decision.decidedAt).toBe('specificity')
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.candidates.map((c) => [c.ruleId, c.specificity, c.priority, c.lostAt])).toEqual(
      [
        ['r-b-ca', 2, null, undefined],
        ['r-a-us', 1, 1, 'specificity'],
      ],
    )
  })

  it('falls back to the smaller rule id and flags the pick as arbitrary (R3)', () => {
    const decisions = resolve(
      input({
        categories: paySchedule,
        rules: [
          rule({
            ruleId: 'r-alpha',
            ruleName: 'Semi-monthly',
            validFrom: '2025-01-01',
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
          rule({
            ruleId: 'r-beta',
            ruleName: 'Bi-weekly',
            validFrom: '2025-01-01',
            policies: gives('pay-schedule', 'bi-weekly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'semi-monthly', source: 'rule', ruleVersionIds: ['r-alpha-v1'] },
    ])
    expect(decision.decidedAt).toBe('rule_id')
    expect(decision.winnerIsArbitrary).toBe(true)
    expect(decision.candidates.map((c) => [c.ruleId, c.lostAt])).toEqual([
      ['r-alpha', undefined],
      ['r-beta', 'rule_id'],
    ])
  })

  it('groups every rule that gives the winning policy and takes decidedAt from the other policy (R3)', () => {
    const decisions = resolve(
      input({
        categories: paySchedule,
        rules: [
          rule({
            ruleId: 'r-ca',
            ruleName: 'California semi-monthly',
            priority: 1,
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'), cond('state', 'is', 'CA'))],
          }),
          rule({
            ruleId: 'r-us',
            ruleName: 'California bi-weekly',
            priority: 9,
            policies: gives('pay-schedule', 'bi-weekly'),
            groups: [include(cond('country', 'is', 'US'), cond('state', 'is', 'CA'))],
          }),
          rule({
            ruleId: 'r-us-any',
            ruleName: 'US semi-monthly',
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'semi-monthly', source: 'rule', ruleVersionIds: ['r-ca-v1', 'r-us-any-v1'] },
    ])
    expect(decision.decidedAt).toBe('priority')
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.candidates.map((c) => [c.ruleId, c.policyId, c.lostAt])).toEqual([
      ['r-ca', 'semi-monthly', undefined],
      ['r-us', 'bi-weekly', 'priority'],
      ['r-us-any', 'semi-monthly', undefined],
    ])
  })

  it('leaves decidedAt undefined when every candidate gives the same policy (R3)', () => {
    const decisions = resolve(
      input({
        categories: paySchedule,
        rules: [
          rule({
            ruleId: 'r-ca',
            ruleName: 'California semi-monthly',
            priority: 1,
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'), cond('state', 'is', 'CA'))],
          }),
          rule({
            ruleId: 'r-us',
            ruleName: 'US semi-monthly',
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'semi-monthly', source: 'rule', ruleVersionIds: ['r-ca-v1', 'r-us-v1'] },
    ])
    expect(decision.decidedAt).toBeUndefined()
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.candidates.map((c) => [c.ruleId, c.lostAt])).toEqual([
      ['r-ca', undefined],
      ['r-us', undefined],
    ])
  })
})

describe('resolve: pins and exclusions (R4)', () => {
  const vacation = [category('vacation', 'one')]

  it('pins vacation for a salesperson the only rule excludes (R4)', () => {
    const decisions = resolve(
      input({
        employee: employee({ employeeId: 'emp-sam', departmentId: 'dep-sales' }),
        categories: vacation,
        rules: [
          rule({
            ruleId: 'r-vac20',
            ruleName: 'US 20-day vacation',
            policies: gives('vacation', 'vac-20'),
            groups: [
              include(cond('country', 'is', 'US')),
              exclude(cond('department_id', 'is', 'dep-sales')),
            ],
          }),
        ],
        overrides: [pin('vac-15', 'vacation', 'pin-vac')],
      }),
    )

    const decision = only(decisions)

    expect(decision.categoryId).toBe('vacation')
    expect(decision.outcome).toBe('pinned')
    expect(decision.policies).toEqual([
      { policyId: 'vac-15', source: 'override', ruleVersionIds: [] },
    ])
    expect(decision.candidates).toEqual([])
    expect(decision.decidedAt).toBeUndefined()
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.blocked).toEqual([])
  })

  it('lets a pin beat a rule that matches (R4)', () => {
    const decisions = resolve(
      input({
        categories: vacation,
        rules: [
          rule({
            ruleId: 'r-vac20',
            ruleName: 'US 20-day vacation',
            policies: gives('vacation', 'vac-20'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
        overrides: [pin('vac-15', 'vacation', 'pin-vac')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('pinned')
    expect(decision.policies).toEqual([
      { policyId: 'vac-15', source: 'override', ruleVersionIds: [] },
    ])
    expect(decision.decidedAt).toBeUndefined()
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.candidates.map((c) => [c.ruleId, c.policyId, c.lostAt])).toEqual([
      ['r-vac20', 'vac-20', 'pin'],
    ])
  })

  it('pins the policy a rule already gives and still names the rule (R4)', () => {
    const decisions = resolve(
      input({
        categories: vacation,
        rules: [
          rule({
            ruleId: 'r-vac15',
            ruleName: 'US 15-day vacation',
            policies: gives('vacation', 'vac-15'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
        overrides: [pin('vac-15', 'vacation', 'pin-vac')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('pinned')
    expect(decision.policies).toEqual([
      { policyId: 'vac-15', source: 'override', ruleVersionIds: ['r-vac15-v1'] },
    ])
    expect(decision.candidates.map((c) => [c.ruleId, c.lostAt])).toEqual([['r-vac15', 'pin']])
  })

  const salesperson = employee({ employeeId: 'emp-sam', departmentId: 'dep-sales' })
  const engineer = employee({ employeeId: 'emp-eng', departmentId: 'dep-eng' })

  const exclusionRules = [
    rule({
      ruleId: 'r-sales-vac20',
      ruleName: 'US 20-day vacation, not Sales',
      priority: 1,
      policies: gives('vacation', 'vac-20'),
      groups: [
        include(cond('country', 'is', 'US')),
        exclude(cond('department_id', 'is', 'dep-sales')),
      ],
    }),
    rule({
      ruleId: 'r-us-vac15',
      ruleName: 'US 15-day vacation',
      priority: 2,
      policies: gives('vacation', 'vac-15'),
      groups: [include(cond('country', 'is', 'US'))],
    }),
  ]

  it('stops only the rule whose exclude group matches (R4)', () => {
    const decisions = resolve(
      input({ employee: salesperson, categories: vacation, rules: exclusionRules }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'vac-15', source: 'rule', ruleVersionIds: ['r-us-vac15-v1'] },
    ])
    expect(decision.candidates.map((c) => c.ruleId)).toEqual(['r-us-vac15'])
    expect(decision.decidedAt).toBeUndefined()
  })

  it('keeps a rule whose exclude group does not match and ranks it by priority (R4)', () => {
    const decisions = resolve(
      input({ employee: engineer, categories: vacation, rules: exclusionRules }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'vac-20', source: 'rule', ruleVersionIds: ['r-sales-vac20-v1'] },
    ])
    expect(decision.candidates.map((c) => [c.ruleId, c.lostAt])).toEqual([
      ['r-sales-vac20', undefined],
      ['r-us-vac15', 'priority'],
    ])
    expect(decision.decidedAt).toBe('priority')
  })

  it('takes the pin with the smallest override id when a category has two pins (R4)', () => {
    const decisions = resolve(
      input({
        categories: vacation,
        overrides: [pin('vac-15', 'vacation', 'pin-b'), pin('vac-20', 'vacation', 'pin-a')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('pinned')
    expect(decision.policies).toEqual([
      { policyId: 'vac-20', source: 'override', ruleVersionIds: [] },
    ])
    expect(decision.candidates).toEqual([])
    expect(decision.decidedAt).toBeUndefined()
  })
})

describe('resolve: several policies in one category (R5, R6)', () => {
  const apps = [category('apps', 'many')]

  it('blocks figma and leaves the blocked candidate in place (R5)', () => {
    const decisions = resolve(
      input({
        categories: apps,
        rules: [appRule('r-design', 'Design tools', 'figma')],
        overrides: [block('figma', 'apps', 'block-figma')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('none')
    expect(decision.policies).toEqual([])
    expect(decision.blocked).toEqual(['figma'])
    expect(decision.candidates.map((c) => [c.ruleId, c.policyId, c.lostAt])).toEqual([
      ['r-design', 'figma', undefined],
    ])
    expect(decision.decidedAt).toBeUndefined()
    expect(decision.winnerIsArbitrary).toBe(false)
  })

  it('keeps the apps that are not blocked (R5)', () => {
    const decisions = resolve(
      input({
        categories: apps,
        rules: [
          appRule('r-design', 'Design tools', 'figma'),
          appRule('r-comms', 'Team chat', 'slack'),
        ],
        overrides: [block('figma', 'apps', 'block-figma')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('all_matches')
    expect(decision.policies).toEqual([
      { policyId: 'slack', source: 'rule', ruleVersionIds: ['r-comms-v1'] },
    ])
    expect(decision.blocked).toEqual(['figma'])
    expect(decision.winnerIsArbitrary).toBe(false)
  })

  it('lists a block on an app no rule gives (R5)', () => {
    const decisions = resolve(
      input({
        categories: apps,
        rules: [appRule('r-design', 'Design tools', 'figma')],
        overrides: [block('slack', 'apps', 'block-slack')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('all_matches')
    expect(decision.policies).toEqual([
      { policyId: 'figma', source: 'rule', ruleVersionIds: ['r-design-v1'] },
    ])
    expect(decision.blocked).toEqual(['slack'])
  })

  it('sorts the blocked list and drops every blocked app (R5)', () => {
    const decisions = resolve(
      input({
        categories: apps,
        rules: [appRule('r-design', 'Design tools', 'figma')],
        overrides: [block('slack', 'apps', 'block-b'), block('figma', 'apps', 'block-a')],
      }),
    )

    const decision = only(decisions)

    expect(decision.blocked).toEqual(['figma', 'slack'])
    expect(decision.outcome).toBe('none')
    expect(decision.policies).toEqual([])
    expect(decision.candidates.map((c) => c.policyId)).toEqual(['figma'])
  })

  it('marks a pinned app as an override and still names the rule that gives it (R6)', () => {
    const decisions = resolve(
      input({
        categories: apps,
        rules: [appRule('r-design', 'Design tools', 'figma')],
        overrides: [pin('figma', 'apps', 'pin-figma')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('all_matches')
    expect(decision.policies).toEqual([
      { policyId: 'figma', source: 'override', ruleVersionIds: ['r-design-v1'] },
    ])
    expect(decision.blocked).toEqual([])
    expect(decision.winnerIsArbitrary).toBe(false)
  })

  it('adds a pinned app that no rule gives (R6)', () => {
    const decisions = resolve(
      input({
        categories: apps,
        overrides: [pin('slack', 'apps', 'pin-slack')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('all_matches')
    expect(decision.policies).toEqual([
      { policyId: 'slack', source: 'override', ruleVersionIds: [] },
    ])
  })

  it('sorts the policies of a many category by policy id (R6)', () => {
    const decisions = resolve(
      input({
        categories: apps,
        rules: [
          appRule('r-comms', 'Team chat', 'slack'),
          appRule('r-design', 'Design tools', 'figma'),
        ],
        overrides: [pin('figma', 'apps', 'pin-figma')],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('all_matches')
    expect(decision.policies).toEqual([
      { policyId: 'figma', source: 'override', ruleVersionIds: ['r-design-v1'] },
      { policyId: 'slack', source: 'rule', ruleVersionIds: ['r-comms-v1'] },
    ])
  })

  it('ignores the category default and leaves a many category empty (R6)', () => {
    const decisions = resolve(
      input({
        categories: [category('apps', 'many', 'slack')],
        rules: [
          rule({
            ruleId: 'r-uk-design',
            ruleName: 'UK design tools',
            policies: gives('apps', 'figma'),
            groups: [include(cond('country', 'is', 'GB'))],
          }),
        ],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('none')
    expect(decision.policies).toEqual([])
    expect(decision.candidates).toEqual([])
    expect(decision.blocked).toEqual([])
    expect(decision.decidedAt).toBeUndefined()
    expect(decision.winnerIsArbitrary).toBe(false)
  })
})

describe('resolve: default policy and gaps (R7)', () => {
  const noUsRule = rule({
    ruleId: 'r-gb-vac20',
    ruleName: 'UK 20-day vacation',
    policies: gives('vacation', 'vac-20'),
    groups: [include(cond('country', 'is', 'GB'))],
  })

  it('falls back to the category default when no rule matches (R7)', () => {
    const decisions = resolve(
      input({
        categories: [category('vacation', 'one', 'vac-15')],
        rules: [noUsRule],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('default')
    expect(decision.policies).toEqual([
      { policyId: 'vac-15', source: 'default', ruleVersionIds: [] },
    ])
    expect(decision.candidates).toEqual([])
    expect(decision.decidedAt).toBeUndefined()
    expect(decision.winnerIsArbitrary).toBe(false)
    expect(decision.blocked).toEqual([])
  })

  it('reports a gap when no rule matches and the category has no default (R7)', () => {
    const decisions = resolve(
      input({
        categories: [category('vacation', 'one')],
        rules: [noUsRule],
      }),
    )

    const decision = only(decisions)

    expect(decision.outcome).toBe('gap')
    expect(decision.policies).toEqual([])
    expect(decision.candidates).toEqual([])
    expect(decision.decidedAt).toBeUndefined()
    expect(decision.winnerIsArbitrary).toBe(false)
  })
})

describe('resolve: output shape', () => {
  it('resolves nothing for an employee who is not employed on the date', () => {
    const decisions = resolve(
      input({
        employee: null,
        categories: [category('pay-schedule', 'one'), category('apps', 'many')],
        rules: [
          rule({
            ruleId: 'r-ca',
            ruleName: 'California semi-monthly',
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
        overrides: [pin('figma', 'apps', 'pin-figma')],
      }),
    )

    expect(decisions).toEqual([])
  })

  it('returns one decision per category in the order the categories were given', () => {
    const decisions = resolve(
      input({
        categories: [
          category('vacation', 'one'),
          category('apps', 'many'),
          category('pay-schedule', 'one'),
        ],
        rules: [
          rule({
            ruleId: 'r-vac',
            ruleName: 'US 20-day vacation',
            policies: gives('vacation', 'vac-20'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
          rule({
            ruleId: 'r-design',
            ruleName: 'Design tools',
            policies: gives('apps', 'figma'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
          rule({
            ruleId: 'r-ca',
            ruleName: 'California semi-monthly',
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
      }),
    )

    expect(decisions.map((decision) => decision.categoryId)).toEqual([
      'vacation',
      'apps',
      'pay-schedule',
    ])
    expect(decisions.map((decision) => decision.outcome)).toEqual([
      'picked',
      'all_matches',
      'picked',
    ])
  })

  it('ignores overrides outside the input categories and blocks inside a one category', () => {
    const decisions = resolve(
      input({
        categories: [category('pay-schedule', 'one')],
        rules: [
          rule({
            ruleId: 'r-ca',
            ruleName: 'California semi-monthly',
            policies: gives('pay-schedule', 'semi-monthly'),
            groups: [include(cond('country', 'is', 'US'))],
          }),
        ],
        overrides: [
          pin('vac-15', 'vacation', 'pin-vac'),
          block('figma', 'apps', 'block-figma'),
          block('semi-monthly', 'pay-schedule', 'block-semi-monthly'),
        ],
      }),
    )

    const decision = only(decisions)

    expect(decision.categoryId).toBe('pay-schedule')
    expect(decision.outcome).toBe('picked')
    expect(decision.policies).toEqual([
      { policyId: 'semi-monthly', source: 'rule', ruleVersionIds: ['r-ca-v1'] },
    ])
    expect(decision.blocked).toEqual([])
  })
})

describe('resolve: determinism', () => {
  const priya = employee({
    employeeId: 'emp-priya',
    country: 'US',
    state: 'CA',
    payType: 'salaried',
  })

  const richCategories = [
    category('pay-schedule', 'one'),
    category('vacation', 'one'),
    category('apps', 'many'),
  ]

  const richRules: RuleVersion[] = [
    // pay-schedule: ties at priority, at validFrom, at rule id, and two rules on one policy.
    rule({
      ruleId: 'r-ca',
      ruleName: 'California semi-monthly',
      priority: 4,
      validFrom: '2025-01-01',
      policies: gives('pay-schedule', 'semi-monthly'),
      groups: [
        include(
          cond('country', 'is', 'US'),
          cond('state', 'is', 'CA'),
          cond('pay_type', 'is', 'salaried'),
        ),
      ],
    }),
    rule({
      ruleId: 'r-twin',
      ruleName: 'California bi-weekly',
      priority: 4,
      validFrom: '2025-01-01',
      policies: gives('pay-schedule', 'bi-weekly'),
      groups: [
        include(
          cond('country', 'is', 'US'),
          cond('state', 'is', 'CA'),
          cond('pay_type', 'is', 'salaried'),
        ),
      ],
    }),
    rule({
      ruleId: 'r-late',
      ruleName: 'Monthly from July',
      priority: 4,
      validFrom: '2025-07-01',
      policies: gives('pay-schedule', 'monthly'),
      groups: [
        include(
          cond('country', 'is', 'US'),
          cond('state', 'is', 'CA'),
          cond('pay_type', 'is', 'salaried'),
        ),
      ],
    }),
    rule({
      ruleId: 'r-low',
      ruleName: 'US semi-monthly fallback',
      priority: 0,
      validFrom: '2024-01-01',
      policies: gives('pay-schedule', 'semi-monthly'),
      groups: [include(cond('country', 'is', 'US'), cond('state', 'is', 'CA'))],
    }),
    rule({
      ruleId: 'r-us',
      ruleName: 'US bi-weekly',
      priority: 10,
      validFrom: '2024-06-01',
      policies: gives('pay-schedule', 'bi-weekly'),
      groups: [include(cond('country', 'is', 'US'))],
    }),
    // vacation: ties at priority and at validFrom.
    rule({
      ruleId: 'r-vac20',
      ruleName: '20-day vacation',
      priority: 2,
      validFrom: '2024-01-01',
      policies: gives('vacation', 'vac-20'),
      groups: [include(cond('department_id', 'is', 'dep-eng'))],
    }),
    rule({
      ruleId: 'r-vac15-prio',
      ruleName: '15-day vacation',
      priority: 7,
      validFrom: '2024-01-01',
      policies: gives('vacation', 'vac-15'),
      groups: [include(cond('country', 'is', 'US'))],
    }),
    rule({
      ruleId: 'r-vac15-late',
      ruleName: '15-day vacation from 2025',
      priority: 2,
      validFrom: '2025-02-01',
      policies: gives('vacation', 'vac-15'),
      groups: [include(cond('department_id', 'is', 'dep-eng'))],
    }),
    // apps: two rules, two pins and a block on each.
    rule({
      ruleId: 'r-design',
      ruleName: 'Design tools',
      policies: gives('apps', 'figma'),
      groups: [include(cond('country', 'is', 'US'))],
    }),
    rule({
      ruleId: 'r-comms',
      ruleName: 'Team chat',
      policies: gives('apps', 'slack'),
      groups: [include(cond('country', 'is', 'US'))],
    }),
  ]

  const richOverrides = [
    pin('figma', 'apps', 'pin-a'),
    pin('slack', 'apps', 'pin-b'),
    block('figma', 'apps', 'block-a'),
    block('slack', 'apps', 'block-b'),
  ]

  const richInput = (o: Partial<ResolveInput> = {}): ResolveInput =>
    input({
      employee: priya,
      categories: richCategories,
      rules: richRules,
      overrides: richOverrides,
      ...o,
    })

  it('resolves the rich fixture to the decisions worked out by hand (determinism)', () => {
    const decisions = resolve(richInput())

    const paySchedule = decisionFor(decisions, 'pay-schedule')
    expect(paySchedule.outcome).toBe('picked')
    expect(paySchedule.policies).toEqual([
      { policyId: 'semi-monthly', source: 'rule', ruleVersionIds: ['r-ca-v1', 'r-low-v1'] },
    ])
    expect(paySchedule.candidates.map((c) => [c.ruleId, c.lostAt])).toEqual([
      ['r-ca', undefined],
      ['r-twin', 'rule_id'],
      ['r-late', 'effective_date'],
      ['r-low', undefined],
      ['r-us', 'specificity'],
    ])
    expect(paySchedule.decidedAt).toBe('rule_id')
    expect(paySchedule.winnerIsArbitrary).toBe(true)

    const vacation = decisionFor(decisions, 'vacation')
    expect(vacation.outcome).toBe('picked')
    expect(vacation.policies).toEqual([
      { policyId: 'vac-20', source: 'rule', ruleVersionIds: ['r-vac20-v1'] },
    ])
    expect(vacation.candidates.map((c) => [c.ruleId, c.lostAt])).toEqual([
      ['r-vac20', undefined],
      ['r-vac15-late', 'effective_date'],
      ['r-vac15-prio', 'priority'],
    ])
    expect(vacation.decidedAt).toBe('effective_date')
    expect(vacation.winnerIsArbitrary).toBe(false)

    const apps = decisionFor(decisions, 'apps')
    expect(apps.outcome).toBe('all_matches')
    expect(apps.policies).toEqual([
      { policyId: 'figma', source: 'override', ruleVersionIds: ['r-design-v1'] },
      { policyId: 'slack', source: 'override', ruleVersionIds: ['r-comms-v1'] },
    ])
    expect(apps.blocked).toEqual(['figma', 'slack'])
  })

  it('returns the same decisions for 20 different rule and override orders (determinism)', () => {
    const base = resolve(richInput())

    expect(base).toHaveLength(3)

    for (let seed = 1; seed <= 20; seed += 1) {
      const reordered = resolve(
        richInput({ rules: shuffled(richRules, seed), overrides: shuffled(richOverrides, seed) }),
      )
      expect(reordered).toEqual(base)
    }
  })

  it('is stable across calls and does not mutate its input (determinism)', () => {
    const given = richInput()
    const before = structuredClone(given)

    const firstRun = resolve(given)
    const secondRun = resolve(given)

    expect(secondRun).toEqual(firstRun)
    expect(given).toEqual(before)
  })
})

describe('compareCandidates', () => {
  it.each([
    {
      what: 'puts the more specific rule first',
      left: candidate({ ruleId: 'r-more-specific', specificity: 3 }),
      right: candidate({ ruleId: 'r-less-specific', specificity: 1 }),
      expected: -1,
    },
    {
      what: 'puts the less specific rule last',
      left: candidate({ ruleId: 'r-less-specific', specificity: 1 }),
      right: candidate({ ruleId: 'r-more-specific', specificity: 3 }),
      expected: 1,
    },
    {
      what: 'checks specificity before priority',
      left: candidate({ ruleId: 'r-specific', specificity: 2, priority: 99 }),
      right: candidate({ ruleId: 'r-any', specificity: 1, priority: 0 }),
      expected: -1,
    },
    {
      what: 'puts the lower priority number first',
      left: candidate({ ruleId: 'r-5', priority: 5 }),
      right: candidate({ ruleId: 'r-20', priority: 20 }),
      expected: -1,
    },
    {
      what: 'puts a priority number before no priority at all',
      left: candidate({ ruleId: 'r-12', priority: 12 }),
      right: candidate({ ruleId: 'r-none', priority: null }),
      expected: -1,
    },
    {
      what: 'puts no priority after a priority number',
      left: candidate({ ruleId: 'r-none', priority: null }),
      right: candidate({ ruleId: 'r-12', priority: 12 }),
      expected: 1,
    },
    {
      what: 'falls from two missing priorities to the earlier validFrom',
      left: candidate({ ruleId: 'r-z', priority: null, validFrom: '2024-01-01' }),
      right: candidate({ ruleId: 'r-a', priority: null, validFrom: '2025-01-01' }),
      expected: -1,
    },
    {
      what: 'checks validFrom before the rule id',
      left: candidate({ ruleId: 'r-z', priority: 3, validFrom: '2024-01-01' }),
      right: candidate({ ruleId: 'r-a', priority: 3, validFrom: '2025-01-01' }),
      expected: -1,
    },
    {
      what: 'puts the smaller rule id first',
      left: candidate({ ruleId: 'r-alpha', priority: 3, validFrom: '2025-01-01' }),
      right: candidate({ ruleId: 'r-beta', priority: 3, validFrom: '2025-01-01' }),
      expected: -1,
    },
    {
      what: 'compares rule ids as strings, not numbers',
      left: candidate({ ruleId: 'r-10', priority: 3 }),
      right: candidate({ ruleId: 'r-9', priority: 3 }),
      expected: -1,
    },
    {
      what: 'treats two candidates that agree on everything as equal',
      left: candidate({ ruleId: 'r-same' }),
      right: candidate({ ruleId: 'r-same' }),
      expected: 0,
    },
  ])('$what', ({ left, right, expected }) => {
    expect(Math.sign(compareCandidates(left, right))).toBe(expected)
    expect(Math.sign(compareCandidates(right, left))).toBe(expected === 0 ? 0 : -expected)
  })
})
