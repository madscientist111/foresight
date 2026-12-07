import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  AttentionReport,
  ExplainResponse,
  PoliciesOnDate,
  PolicyHolderPage,
  ProblemDetails,
} from '@foresight/contracts'
import { listChangesForCompany } from '../../src/db/queries/assignment_changes.queries.js'
import { getCategoryByKey, listCategories } from '../../src/db/queries/categories.queries.js'
import { getEmployeeByEmail, listEmployees } from '../../src/db/queries/employees.queries.js'
import { listAssignmentsForCompany } from '../../src/db/queries/policy_assignments.queries.js'
import { listLivePoliciesForCategory } from '../../src/db/queries/policies.queries.js'
import {
  GLOBEX_COMPANY_ID,
  SEED_COMPANY_ID,
  SEED_PASSWORD,
  SEED_TIMEZONE,
} from '../../src/db/seed-data.js'
import { seed } from '../../src/db/seed.js'
import type { Category, Employee, Policy } from '../../src/db/schema/index.js'
import { resolveAt } from '../../src/derive/build.js'
import { createDerive, deriveQueries } from '../../src/derive/load.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import { enqueueStartupJobs } from '../../src/recompute/index.js'
import { createFixtures, type CompanyRef, type Fixtures } from '../fixtures/index.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn } from '../helpers/auth.js'
import { TODAY, createTestClock, createTestRecompute } from '../recompute/helpers.js'

const derive = createDerive({ queries: deriveQueries })

// Today, a date before Priya's department move (2024-06-01), the move itself, Tom's last day and the
// day after (his version ends 2026-10-01), and an ordinary past date.
const DATES = [TODAY, '2024-05-15', '2024-06-01', '2026-09-30', '2026-10-01', '2025-01-01']

// The seed plus the start-up drain is the heavy part; the F2 sweep and the one-row paging loop make
// hundreds of requests. Both get more than the default budget on a loaded machine.
const HOOK_TIMEOUT_MS = 120_000
const SLOW_TEST_TIMEOUT_MS = 120_000

// The three sources a policy view can show; a row the API returns must name one of them.
const SOURCES = new Set(['rule', 'override', 'default'])

type Caller = ReturnType<typeof asUser>

type CategoryPolicies = { categoryId: string; policies: string[] }

type DeniedRoute = {
  name: string
  method: 'GET' | 'POST'
  path: () => string
  init?: () => RequestInit
}

const bodyOf = async <T>(res: Response): Promise<T> => (await res.json()) as T

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** One `<policyId>/<source>` line per policy, per category; sorted so category order never matters. */
const policiesBySource = (view: PoliciesOnDate): CategoryPolicies[] =>
  view.categories.map((category) => ({
    categoryId: category.categoryId,
    policies: category.policies.map((policy) => `${policy.policyId}/${policy.source}`).toSorted(),
  }))

/** Every policy id a view mentions: held, picked, candidates and blocks; sorted and distinct. */
const policyIdsIn = (view: PoliciesOnDate): string[] =>
  [
    ...new Set(
      view.categories.flatMap((category) => [
        ...category.policies.map((policy) => policy.policyId),
        ...category.reason.policies.map((policy) => policy.policyId),
        ...category.reason.candidates.map((candidate) => candidate.policyId),
        ...category.reason.blocked,
      ]),
    ),
  ].toSorted()

const asLines = (entries: CategoryPolicies[]): string[] =>
  entries.map((entry) => `${entry.categoryId}:${entry.policies.join(',')}`).toSorted()

const categoryIn = (view: PoliciesOnDate, key: string) => {
  const category = view.categories.find((entry) => entry.key === key)
  if (category === undefined) throw new Error(`category ${key} is not in the view`)
  return category
}

const namesIn = (view: PoliciesOnDate, key: string): string[] =>
  categoryIn(view, key).policies.map((policy) => policy.name)

describe('read API on the seed', () => {
  let t: TestApp
  let fx: Fixtures

  let asHr: Caller
  let asPriya: Caller
  let asSam: Caller

  let payCategory: Category
  let holidayCategory: Category
  let ukHolidays: Policy
  let semiMonthly: Policy
  let biWeekly: Policy

  let priya: Employee
  let sam: Employee
  let nina: Employee
  let maya: Employee
  let lukas: Employee
  let tom: Employee
  let omar: Employee

  let stalePinId: string
  let failedJobId: string
  let baseline: { assignments: number; changes: number }

  const employeeByEmail = async (email: string): Promise<Employee> => {
    const employee = await getEmployeeByEmail(t.db, SEED_COMPANY_ID, email)
    if (employee === undefined) throw new Error(`seed had no employee ${email}`)
    return employee
  }

  const categoryByKey = async (key: string): Promise<Category> => {
    const category = await getCategoryByKey(t.db, SEED_COMPANY_ID, key)
    if (category === undefined) throw new Error(`seed had no category ${key}`)
    return category
  }

  const policyNamed = async (categoryId: string, name: string): Promise<Policy> => {
    const policies = await listLivePoliciesForCategory(t.db, SEED_COMPANY_ID, categoryId)
    const policy = policies.find((candidate) => candidate.name === name)
    if (policy === undefined) throw new Error(`category ${categoryId} had no policy ${name}`)
    return policy
  }

  beforeAll(async () => {
    const clock = createTestClock()
    t = await createTestApp({ clock })
    await seed({ db: t.db, clock, logger: createSilentLogger(), auth: t.auth })
    fx = createFixtures(t.db, { auth: t.auth })
    const acme: CompanyRef = { companyId: SEED_COMPANY_ID, timezone: SEED_TIMEZONE }

    payCategory = await categoryByKey('pay_schedule')
    holidayCategory = await categoryByKey('holiday_calendar')
    ukHolidays = await policyNamed(holidayCategory.id, 'UK holidays')
    semiMonthly = await policyNamed(payCategory.id, 'Semi-monthly')
    biWeekly = await policyNamed(payCategory.id, 'Bi-weekly')

    priya = await employeeByEmail('priya@acme.test')
    sam = await employeeByEmail('sam@acme.test')
    nina = await employeeByEmail('nina@acme.test')
    maya = await employeeByEmail('maya@acme.test')
    lukas = await employeeByEmail('lukas@acme.test')
    tom = await employeeByEmail('tom@acme.test')
    omar = await employeeByEmail('omar@acme.test')

    // Before the drain: a pin the "UK holidays" rule already gives Maya, so the attention report
    // must call it stale. Recorded first so the start-up recompute stores it.
    stalePinId = await fx.override(acme, {
      employeeId: maya.id,
      policyId: ukHolidays.id,
      kind: 'pin',
      validFrom: '2025-01-01',
      reason: 'stale pin fixture',
    })

    await enqueueStartupJobs({ db: t.db, clock, companyIds: [SEED_COMPANY_ID, GLOBEX_COMPANY_ID] })
    await createTestRecompute(t.db, clock).drain()

    // After the drain: a company that already has a job gets no start-up job, so this one stays.
    failedJobId = (
      await fx.job(
        acme,
        { type: 'employees', ids: [lukas.id], from: '2026-12-01' },
        { status: 'failed', attempts: 5, error: 'boom' },
      )
    ).id

    asHr = asUser(t.app, await signIn(t.app, 'hr@acme.test', SEED_PASSWORD))
    asPriya = asUser(t.app, await signIn(t.app, 'priya@acme.test', SEED_PASSWORD))
    asSam = asUser(t.app, await signIn(t.app, 'sam@acme.test', SEED_PASSWORD))

    baseline = {
      assignments: (await listAssignmentsForCompany(t.db, SEED_COMPANY_ID)).length,
      changes: (await listChangesForCompany(t.db, SEED_COMPANY_ID)).length,
    }
  }, HOOK_TIMEOUT_MS)

  afterAll(async () => {
    await t.close()
  })

  it(
    'F2: every seeded employee and date answers exactly the resolver decisions',
    async () => {
      const ctx = await derive.loadCompanyContext(t.db, SEED_COMPANY_ID)
      const employees = await listEmployees(t.db, SEED_COMPANY_ID)
      const categories = await listCategories(t.db, SEED_COMPANY_ID)
      const timelines = await derive.loadEmployeeTimelines(
        t.db,
        SEED_COMPANY_ID,
        employees.map((employee) => employee.id),
      )

      const mismatches: string[] = []
      for (const employee of employees) {
        const timeline = timelines.get(employee.id)
        if (timeline === undefined) throw new Error(`no timeline for ${employee.email}`)
        for (const date of DATES) {
          const res = await asHr(`/api/employees/${employee.id}/policies?date=${date}`)
          if (res.status !== 200) {
            mismatches.push(`${employee.email} ${date}: status ${res.status}`)
            continue
          }

          const view = await bodyOf<PoliciesOnDate>(res)
          if (view.employeeId !== employee.id) {
            mismatches.push(`${employee.email} ${date}: employeeId ${view.employeeId}`)
          }
          if (view.date !== date) mismatches.push(`${employee.email} ${date}: date ${view.date}`)
          if (view.computed !== 'stored') {
            mismatches.push(`${employee.email} ${date}: computed ${view.computed}`)
          }

          const decisions = resolveAt(ctx, timeline, date)
          if (decisions.length === 0) {
            if (view.employed) {
              mismatches.push(`${employee.email} ${date}: employed ${view.employed}`)
            }
            if (view.categories.length !== 0) {
              mismatches.push(`${employee.email} ${date}: ${view.categories.length} categories`)
            }
            continue
          }

          if (!view.employed) {
            mismatches.push(`${employee.email} ${date}: employed ${view.employed}`)
          }
          if (view.categories.length !== categories.length) {
            mismatches.push(
              `${employee.email} ${date}: ${view.categories.length} of ${categories.length} categories`,
            )
          }

          const stored = asLines(policiesBySource(view))
          const resolved = asLines(
            decisions.map((decision) => ({
              categoryId: decision.categoryId,
              policies: decision.policies
                .map((policy) => `${policy.policyId}/${policy.source}`)
                .toSorted(),
            })),
          )
          if (JSON.stringify(stored) !== JSON.stringify(resolved)) {
            mismatches.push(`${employee.email} ${date}: stored ${stored} resolved ${resolved}`)
          }
        }
      }

      expect(mismatches).toEqual([])
    },
    SLOW_TEST_TIMEOUT_MS,
  )

  it('F2: reads today from the stored rows and tomorrow from the resolver', async () => {
    const todayRes = await asHr(`/api/employees/${sam.id}/policies?date=${TODAY}`)
    expect(todayRes.status).toBe(200)
    const today = await bodyOf<PoliciesOnDate>(todayRes)
    expect(today.computed).toBe('stored')
    expect(today.employed).toBe(true)
    expect(namesIn(today, 'vacation')).toEqual(['15 days'])

    const tomorrowRes = await asHr(`/api/employees/${sam.id}/policies?date=2026-12-07`)
    expect(tomorrowRes.status).toBe(200)
    const tomorrow = await bodyOf<PoliciesOnDate>(tomorrowRes)
    expect(tomorrow.computed).toBe('resolved')
    expect(tomorrow.employed).toBe(true)
    expect(namesIn(tomorrow, 'vacation')).toEqual(['20 days'])
  })

  it('A3: a pre-start employee has no policies before their first day', async () => {
    const beforeRes = await asHr(`/api/employees/${nina.id}/policies?date=2026-12-20`)
    expect(beforeRes.status).toBe(200)
    const before = await bodyOf<PoliciesOnDate>(beforeRes)
    expect(before.employed).toBe(false)
    expect(before.categories).toEqual([])
    expect(before.computed).toBe('resolved')

    const startRes = await asHr(`/api/employees/${nina.id}/policies?date=2027-01-05`)
    expect(startRes.status).toBe(200)
    const start = await bodyOf<PoliciesOnDate>(startRes)
    expect(start.employed).toBe(true)
    expect(start.computed).toBe('resolved')
    expect(categoryIn(start, 'pay_schedule').policies).toHaveLength(1)
  })

  it('explains a stored decision: the winner, every loser and the names', async () => {
    const res = await asHr(
      `/api/employees/${priya.id}/policies/${payCategory.id}/explain?date=${TODAY}`,
    )
    expect(res.status).toBe(200)
    const explain = await bodyOf<ExplainResponse>(res)

    expect(explain.computed).toBe('stored')
    expect(explain.employeeId).toBe(priya.id)
    expect(explain.date).toBe(TODAY)
    expect(explain.category.key).toBe('pay_schedule')
    expect(explain.category.policies.map((policy) => policy.name)).toEqual(['Semi-monthly'])
    expect(explain.category.reason.decidedAt).toBe('specificity')

    const loser = explain.category.reason.candidates.find(
      (candidate) => candidate.ruleName === 'US bi-weekly',
    )
    expect(loser?.lostAt).toBe('specificity')
    expect(explain.rules.map((rule) => rule.ruleName)).toContain('California semi-monthly')

    expect(explain.policyNames[semiMonthly.id]).toBe('Semi-monthly')
    expect(explain.policyNames[biWeekly.id]).toBe('Bi-weekly')

    const unknownCategory = await asHr(
      `/api/employees/${priya.id}/policies/${uuidv7()}/explain?date=${TODAY}`,
    )
    expect(unknownCategory.status).toBe(404)

    const badDate = await asHr(
      `/api/employees/${priya.id}/policies/${payCategory.id}/explain?date=2026-13-01`,
    )
    expect(badDate.status).toBe(422)

    const notEmployed = await asHr(
      `/api/employees/${nina.id}/policies/${payCategory.id}/explain?date=2026-12-20`,
    )
    expect(notEmployed.status).toBe(422)
    expect((await problemOf(notEmployed)).code).toBe('not_employed')
  })

  it('attention: gaps, defaults, stale pins and failed jobs, without the offboarded or pre-start', async () => {
    const res = await asHr('/api/reports/attention')
    expect(res.status).toBe(200)
    const report = await bodyOf<AttentionReport>(res)

    expect(report.date).toBe(TODAY)
    expect(report.gaps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          employeeId: lukas.id,
          fullName: 'Lukas Weber',
          categoryId: holidayCategory.id,
          categoryName: 'Holiday calendar',
        }),
      ]),
    )
    expect(report.onDefault).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          employeeId: lukas.id,
          categoryId: payCategory.id,
          policyName: 'Monthly',
        }),
        expect.objectContaining({ employeeId: maya.id, categoryId: payCategory.id }),
      ]),
    )
    expect(report.arbitraryWinners).toEqual([])
    expect(report.stalePins).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          overrideId: stalePinId,
          employeeId: maya.id,
          categoryId: holidayCategory.id,
          policyName: 'UK holidays',
        }),
      ]),
    )
    expect(report.failedJobs).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: failedJobId, error: 'boom' })]),
    )

    const absent = new Set([tom.id, nina.id])
    const people = [
      ...report.gaps,
      ...report.onDefault,
      ...report.arbitraryWinners,
      ...report.stalePins,
    ]
    expect(people.filter((entry) => absent.has(entry.employeeId))).toEqual([])

    expect(report.counts).toEqual({
      gaps: report.gaps.length,
      onDefault: report.onDefault.length,
      arbitraryWinners: report.arbitraryWinners.length,
      stalePins: report.stalePins.length,
      failedJobs: report.failedJobs.length,
    })
  })

  it("attention: Omar's pin is not stale, the rules alone would give him Bi-weekly", async () => {
    const report = await bodyOf<AttentionReport>(await asHr('/api/reports/attention'))
    expect(report.stalePins.filter((pin) => pin.employeeId === omar.id)).toEqual([])

    const view = await bodyOf<PoliciesOnDate>(await asHr(`/api/employees/${omar.id}/policies`))
    const pay = categoryIn(view, 'pay_schedule')
    expect(pay.outcome).toBe('pinned')
    // Same specificity; US bi-weekly has priority 10 and Contractor monthly none, so it ranks first.
    expect(
      pay.reason.candidates.map(
        (candidate) => `${candidate.ruleName}:${view.policyNames[candidate.policyId]}`,
      ),
    ).toEqual(['US bi-weekly:Bi-weekly', 'Contractor monthly:Monthly'])
  })

  it("policyNames: Sam's own page names the policy HR removed from him", async () => {
    const res = await asSam('/api/me/policies')
    expect(res.status).toBe(200)
    const mine = await bodyOf<PoliciesOnDate>(res)
    expect(mine.employeeId).toBe(sam.id)

    const apps = categoryIn(mine, 'app_access')
    expect(apps.reason.blocked.map((id) => mine.policyNames[id])).toEqual(['Figma'])
    expect(Object.keys(mine.policyNames).toSorted()).toEqual(policyIdsIn(mine))
  })

  it('policyNames: every resolve item names each policy id it mentions, stored and resolved', async () => {
    for (const date of [TODAY, '2027-01-01']) {
      const res = await asHr('/api/resolve', postJson({ date, employeeIds: [sam.id, omar.id] }))
      expect(res.status).toBe(200)
      const page = await bodyOf<{ items: PoliciesOnDate[] }>(res)
      expect(page.items).toHaveLength(2)

      for (const item of page.items) {
        expect(Object.keys(item.policyNames).toSorted()).toEqual(policyIdsIn(item))
        expect(Object.values(item.policyNames).every((name) => name.length > 0)).toBe(true)
      }
      const samItem = page.items.find((item) => item.employeeId === sam.id)
      const blocked = samItem ? categoryIn(samItem, 'app_access').reason.blocked : []
      expect(blocked.map((id) => samItem?.policyNames[id])).toEqual(['Figma'])
    }

    const offRes = await asHr(
      '/api/resolve',
      postJson({ date: '2027-01-01', employeeIds: [tom.id] }),
    )
    const [off] = (await bodyOf<{ items: PoliciesOnDate[] }>(offRes)).items
    expect(off?.employed).toBe(false)
    expect(off?.policyNames).toEqual({})
  })

  const deniedRoutes: DeniedRoute[] = [
    {
      name: 'policies on a date',
      method: 'GET',
      path: () => `/api/employees/${priya.id}/policies`,
    },
    {
      name: 'explain',
      method: 'GET',
      path: () => `/api/employees/${priya.id}/policies/${payCategory.id}/explain`,
    },
    {
      name: 'assignment history',
      method: 'GET',
      path: () => `/api/employees/${priya.id}/assignment-history`,
    },
    {
      name: 'resolve',
      method: 'POST',
      path: () => '/api/resolve',
      init: () => postJson({ date: TODAY }),
    },
    { name: 'change feed', method: 'GET', path: () => '/api/assignment-changes' },
    { name: 'notices', method: 'GET', path: () => '/api/notices' },
    { name: 'events', method: 'GET', path: () => '/api/events' },
    { name: 'jobs', method: 'GET', path: () => '/api/jobs' },
    { name: 'one job', method: 'GET', path: () => `/api/jobs/${failedJobId}` },
    { name: 'attention report', method: 'GET', path: () => '/api/reports/attention' },
    {
      name: 'policy holders',
      method: 'GET',
      path: () => `/api/policies/${semiMonthly.id}/assignments`,
    },
  ]

  it.each(deniedRoutes)('A7: $name is 403 for an employee', async (route) => {
    const res = await asPriya(route.path(), route.init?.())
    expect(res.status).toBe(403)
  })

  it('A7: an employee reads only their own policies', async () => {
    const mineRes = await asPriya('/api/me/policies')
    expect(mineRes.status).toBe(200)
    const mine = await bodyOf<PoliciesOnDate>(mineRes)
    expect(mine.employeeId).toBe(priya.id)
    expect(mine.employed).toBe(true)
    expect(mine.computed).toBe('stored')
    expect(namesIn(mine, 'pay_schedule')).toEqual(['Semi-monthly'])

    const futureRes = await asPriya('/api/me/policies?date=2027-01-01')
    expect(futureRes.status).toBe(200)
    const future = await bodyOf<PoliciesOnDate>(futureRes)
    expect(future.employeeId).toBe(priya.id)
    expect(future.computed).toBe('resolved')

    // hr@acme.test is a login without an employee row.
    const noRecordRes = await asHr('/api/me/policies')
    expect(noRecordRes.status).toBe(404)
    expect((await problemOf(noRecordRes)).code).toBe('no_employee_record')

    // An employee can never point the route at someone else: the query schema refuses the field.
    const otherRes = await asPriya(`/api/me/policies?employeeId=${sam.id}`)
    expect(otherRes.status).toBe(422)
  })

  it('company isolation: another company sees neither Acme records nor Acme people', async () => {
    const asGlobexHr = asUser(t.app, await signIn(t.app, 'hr@globex.test', SEED_PASSWORD))

    expect((await asGlobexHr(`/api/employees/${priya.id}/policies`)).status).toBe(404)
    expect((await asGlobexHr(`/api/jobs/${failedJobId}`)).status).toBe(404)

    const res = await asGlobexHr('/api/reports/attention')
    expect(res.status).toBe(200)
    const report = await bodyOf<AttentionReport>(res)
    const acme = new Set((await listEmployees(t.db, SEED_COMPANY_ID)).map((e) => e.id))
    const people = [
      ...report.gaps,
      ...report.onDefault,
      ...report.arbitraryWinners,
      ...report.stalePins,
    ]
    expect(people.filter((entry) => acme.has(entry.employeeId))).toEqual([])
    expect(report.failedJobs.map((job) => job.id)).not.toContain(failedJobId)
  })

  it(
    'holders: the semi-monthly page names Priya and pages by cursor without repeats',
    async () => {
      const res = await asHr(`/api/policies/${semiMonthly.id}/assignments`)
      expect(res.status).toBe(200)
      const page = await bodyOf<PolicyHolderPage>(res)

      const priyaHolder = page.items.find((item) => item.employeeId === priya.id)
      expect(priyaHolder?.fullName).toBe('Priya Sharma')
      // Every item states where its policy comes from; the seed pins nothing onto this policy.
      expect(page.items.filter((item) => !SOURCES.has(item.source))).toEqual([])
      expect(page.items.every((item) => item.source === 'rule')).toBe(true)
      // Today is the stored path, so every item carries the range it was read from.
      expect(page.items.filter((item) => item.validFrom === undefined)).toEqual([])

      const allRes = await asHr(`/api/policies/${semiMonthly.id}/assignments?limit=500`)
      expect(allRes.status).toBe(200)
      const all = await bodyOf<PolicyHolderPage>(allRes)
      expect(all.items.length).toBeGreaterThan(1)

      const paged: string[] = []
      let cursor: string | null = null
      while (cursor !== null || paged.length === 0) {
        const url =
          cursor === null
            ? `/api/policies/${semiMonthly.id}/assignments?limit=1`
            : `/api/policies/${semiMonthly.id}/assignments?limit=1&cursor=${encodeURIComponent(cursor)}`
        const pageRes = await asHr(url)
        expect(pageRes.status).toBe(200)
        const one = await bodyOf<PolicyHolderPage>(pageRes)
        expect(one.items.length).toBeLessThanOrEqual(1)
        paged.push(...one.items.map((item) => item.employeeId))
        cursor = one.nextCursor
        if (paged.length > all.items.length + 1) throw new Error('paging never reached the end')
      }

      expect(paged).toHaveLength(all.items.length)
      expect(new Set(paged).size).toBe(paged.length)
      expect(paged.toSorted()).toEqual(all.items.map((item) => item.employeeId).toSorted())

      expect((await asHr(`/api/policies/${uuidv7()}/assignments`)).status).toBe(404)
    },
    SLOW_TEST_TIMEOUT_MS,
  )

  it('repeat: two reads answer the same body and no read writes a row', async () => {
    const first = await asHr(`/api/employees/${priya.id}/policies`)
    expect(first.status).toBe(200)
    const firstBody = await first.text()

    const second = await asHr(`/api/employees/${priya.id}/policies`)
    expect(second.status).toBe(200)
    expect(await second.text()).toBe(firstBody)

    expect({
      assignments: (await listAssignmentsForCompany(t.db, SEED_COMPANY_ID)).length,
      changes: (await listChangesForCompany(t.db, SEED_COMPANY_ID)).length,
    }).toEqual(baseline)
    expect(baseline.assignments).toBeGreaterThan(0)
    expect(baseline.changes).toBeGreaterThan(0)
  })
})
