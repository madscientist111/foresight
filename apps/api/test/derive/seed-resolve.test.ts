import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAuth } from '../../src/auth/auth.js'
import type { DbHandle } from '../../src/db/client.js'
import { getCategoryByKey } from '../../src/db/queries/categories.queries.js'
import { getEmployeeByEmail, listEmployees } from '../../src/db/queries/employees.queries.js'
import { listLivePoliciesForCategory } from '../../src/db/queries/policies.queries.js'
import { listCurrentVersionsForRule } from '../../src/db/queries/rule_versions.queries.js'
import { listRules } from '../../src/db/queries/rules.queries.js'
import { SEED_COMPANY_ID } from '../../src/db/seed-data.js'
import { seed } from '../../src/db/seed.js'
import { buildInput, resolveAt } from '../../src/derive/build.js'
import { createDerive, deriveQueries } from '../../src/derive/load.js'
import type { CompanyContext, EmployeeTimeline } from '../../src/derive/types.js'
import { createPinnedClock } from '../../src/lib/clock.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { resolve } from '../../src/resolver/resolve.js'
import type { CategoryDecision } from '../../src/resolver/types.js'
import { TEST_AUTH_SECRET, TEST_BASE_URL } from '../helpers/app.js'
import { createTestDb } from '../helpers/db.js'

const derive = createDerive({ queries: deriveQueries })

const CATEGORY_KEYS = [
  'pay_schedule',
  'vacation',
  'holiday_calendar',
  'app_access',
  'trainings',
] as const

describe('the seeded demo resolves to the documented decisions', () => {
  let handle: DbHandle
  let contextPromise: Promise<CompanyContext> | undefined
  let categoryIds: Map<string, string>
  let policyNames: Map<string, string>
  let ruleNames: Map<string, string>

  beforeAll(async () => {
    handle = await createTestDb()
    await seed({
      db: handle.db,
      clock: createPinnedClock('2026-12-06'),
      logger: createSilentLogger(),
      auth: createAuth({ db: handle.db, secret: TEST_AUTH_SECRET, baseURL: TEST_BASE_URL }),
    })

    categoryIds = new Map()
    policyNames = new Map()
    for (const key of CATEGORY_KEYS) {
      const category = await getCategoryByKey(handle.db, SEED_COMPANY_ID, key)
      if (!category) throw new Error(`seed-resolve test: category ${key} not found`)
      categoryIds.set(key, category.id)
      const policies = await listLivePoliciesForCategory(handle.db, SEED_COMPANY_ID, category.id)
      for (const policy of policies) policyNames.set(policy.id, policy.name)
    }

    ruleNames = new Map()
    for (const rule of await listRules(handle.db, SEED_COMPANY_ID)) {
      for (const version of await listCurrentVersionsForRule(handle.db, SEED_COMPANY_ID, rule.id)) {
        ruleNames.set(version.id, rule.name)
      }
    }
  })

  afterAll(async () => {
    await handle.close()
  })

  // Loaded once for the file, but inside a test: a stubbed loader must fail each test, not the hook.
  const companyContext = (): Promise<CompanyContext> =>
    (contextPromise ??= derive.loadCompanyContext(handle.db, SEED_COMPANY_ID))

  const employeeByName = async (name: string) => {
    const employee = await getEmployeeByEmail(handle.db, SEED_COMPANY_ID, `${name}@acme.test`)
    if (!employee) throw new Error(`seed-resolve test: ${name}@acme.test not found`)
    return employee
  }

  const timelineFor = async (name: string): Promise<EmployeeTimeline> => {
    const employee = await employeeByName(name)
    return derive.loadEmployeeTimeline(handle.db, SEED_COMPANY_ID, employee.id)
  }

  const categoryDecision = (
    decisions: readonly CategoryDecision[],
    categoryKey: string,
  ): CategoryDecision => {
    const categoryId = categoryIds.get(categoryKey)
    if (categoryId === undefined)
      throw new Error(`seed-resolve test: unknown category ${categoryKey}`)
    const decision = decisions.find((entry) => entry.categoryId === categoryId)
    if (!decision) throw new Error(`seed-resolve test: no decision for ${categoryKey}`)
    return decision
  }

  const decisionOn = async (
    name: string,
    categoryKey: string,
    date: string,
  ): Promise<CategoryDecision> =>
    categoryDecision(resolveAt(await companyContext(), await timelineFor(name), date), categoryKey)

  const policyName = (policyId: string): string => policyNames.get(policyId) ?? policyId
  const ruleName = (ruleVersionId: string): string => ruleNames.get(ruleVersionId) ?? ruleVersionId
  const givenPolicies = (decision: CategoryDecision): string[] =>
    decision.policies.map((policy) => policyName(policy.policyId))
  const candidateOf = (decision: CategoryDecision, rule: string) =>
    decision.candidates.find((candidate) => ruleName(candidate.ruleVersionId) === rule)

  it('gives Priya the California semi-monthly schedule on specificity (R1)', async () => {
    const decision = await decisionOn('priya', 'pay_schedule', '2026-12-06')

    expect(decision.outcome).toBe('picked')
    expect(
      decision.policies.map((policy) => ({
        policy: policyName(policy.policyId),
        source: policy.source,
        rules: policy.ruleVersionIds.map(ruleName),
      })),
    ).toEqual([{ policy: 'Semi-monthly', source: 'rule', rules: ['California semi-monthly'] }])
    expect(decision.decidedAt).toBe('specificity')

    const biweekly = candidateOf(decision, 'US bi-weekly')
    if (!biweekly) throw new Error('seed-resolve test: US bi-weekly is not a candidate')
    expect(policyName(biweekly.policyId)).toBe('Bi-weekly')
    expect(biweekly.lostAt).toBe('specificity')
  })

  it('pins Omar to Monthly even though a matching rule ranks him', async () => {
    const decision = await decisionOn('omar', 'pay_schedule', '2026-12-06')

    expect(decision.outcome).toBe('pinned')
    expect(
      decision.policies.map((policy) => ({
        policy: policyName(policy.policyId),
        source: policy.source,
        rules: policy.ruleVersionIds.map(ruleName),
      })),
    ).toEqual([{ policy: 'Monthly', source: 'override', rules: ['Contractor monthly'] }])
    expect(decision.decidedAt).toBeUndefined()
  })

  it('without the pin Omar falls to US bi-weekly on priority over Contractor monthly', async () => {
    const timeline = await timelineFor('omar')
    const unpinned: EmployeeTimeline = {
      ...timeline,
      overrides: timeline.overrides.filter((override) => override.kind !== 'pin'),
    }

    const decision = categoryDecision(
      resolve(buildInput(await companyContext(), unpinned, '2026-12-06')),
      'pay_schedule',
    )

    expect(decision.outcome).toBe('picked')
    expect(givenPolicies(decision)).toEqual(['Bi-weekly'])
    expect(decision.decidedAt).toBe('priority')

    const contractor = candidateOf(decision, 'Contractor monthly')
    if (!contractor) throw new Error('seed-resolve test: Contractor monthly is not a candidate')
    expect(policyName(contractor.policyId)).toBe('Monthly')
    expect(contractor.lostAt).toBe('priority')
  })

  it('never leaves a one-category on an arbitrary rule-id tie for any seeded employee', async () => {
    const employees = await listEmployees(handle.db, SEED_COMPANY_ID)
    const timelines = await derive.loadEmployeeTimelines(
      handle.db,
      SEED_COMPANY_ID,
      employees.map((employee) => employee.id),
    )
    const context = await companyContext()

    const offenders: string[] = []
    for (const employee of employees) {
      const timeline = timelines.get(employee.id)
      if (!timeline) throw new Error(`seed-resolve test: no timeline for ${employee.email}`)

      for (const decision of resolveAt(context, timeline, '2026-12-06')) {
        const category = context.categories.find((entry) => entry.id === decision.categoryId)
        if (category?.cardinality === 'one' && decision.winnerIsArbitrary) {
          offenders.push(`${employee.email} ${category.key}`)
        }
      }
    }

    expect(offenders).toEqual([])
  })

  it("moves Sam's vacation from 15 to 20 days on the two-year anniversary", async () => {
    expect(givenPolicies(await decisionOn('sam', 'vacation', '2026-12-06'))).toEqual(['15 days'])
    expect(givenPolicies(await decisionOn('sam', 'vacation', '2026-12-07'))).toEqual(['20 days'])
  })

  it('gives Ana the manager training because she manages Dana', async () => {
    const decision = await decisionOn('ana', 'trainings', '2026-12-06')

    expect(givenPolicies(decision)).toContain('Manager training')
    expect(givenPolicies(decision).toSorted()).toEqual(['Manager training', 'Security basics'])
  })

  it('leaves Lukas without a holiday calendar and on the default pay schedule (R7)', async () => {
    const holiday = await decisionOn('lukas', 'holiday_calendar', '2026-12-06')
    expect(holiday.outcome).toBe('gap')
    expect(holiday.policies).toEqual([])

    const pay = await decisionOn('lukas', 'pay_schedule', '2026-12-06')
    expect(pay.outcome).toBe('default')
    expect(
      pay.policies.map((policy) => ({
        policy: policyName(policy.policyId),
        source: policy.source,
      })),
    ).toEqual([{ policy: 'Monthly', source: 'default' }])
  })

  it('gives Grace the executive vacation over the two-year rule on priority', async () => {
    const decision = await decisionOn('grace', 'vacation', '2026-12-06')

    expect(decision.outcome).toBe('picked')
    expect(givenPolicies(decision)).toEqual(['Executive flexible'])
    expect(decision.decidedAt).toBe('priority')

    const twoYear = candidateOf(decision, 'Two-year vacation')
    if (!twoYear) throw new Error('seed-resolve test: Two-year vacation is not a candidate')
    expect(twoYear.lostAt).toBe('priority')
  })
})
