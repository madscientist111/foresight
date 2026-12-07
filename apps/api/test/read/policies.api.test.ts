import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  AssignmentHistory,
  CategoryView,
  ExplainResponse,
  PoliciesOnDate,
  PolicyHolderPage,
  ProblemDetails,
  ResolveRequestInput,
  ResolveResponse,
} from '@foresight/contracts'
import {
  getEmployeeVersionById,
  insertEmployeeVersion,
} from '../../src/db/queries/employee_versions.queries.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import {
  createFixtures,
  type CategoryRef,
  type CompanyRef,
  type Fixtures,
} from '../fixtures/index.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn } from '../helpers/auth.js'
import {
  createTestClock,
  createTestRecompute,
  replaceEmployeeVersion,
  snapshot,
  START,
  type Snapshot,
  type TestClock,
} from '../recompute/helpers.js'

type FxEmployee = Awaited<ReturnType<Fixtures['employee']>>
type FxJob = Awaited<ReturnType<Fixtures['job']>>
type FxRule = Awaited<ReturnType<Fixtures['rule']>>
type FxUser = Awaited<ReturnType<Fixtures['user']>>
type Caller = ReturnType<typeof asUser>

const bodyOf = async <T>(res: Response): Promise<T> => (await res.json()) as T

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const categoryOf = (body: PoliciesOnDate, key: string): CategoryView => {
  const found = body.categories.find((category) => category.key === key)
  if (found === undefined) throw new Error(`no category ${key}`)
  return found
}

const firstOf = <T>(items: readonly T[]): T => {
  const [first] = items
  if (first === undefined) throw new Error('expected at least one item')
  return first
}

const names = (view: CategoryView): string[] => view.policies.map((policy) => policy.name)

const policyIds = (view: CategoryView): string[] => view.policies.map((policy) => policy.policyId)

const holdersPathOf = (policyId: string): string => `/api/policies/${policyId}/assignments`

// The story of this file: one company with a pay category (default + US rule), an app category
// with a rule that only starts in 2027, a holiday category without a default, and people whose
// stored rows cross every boundary: a default, a gap, a country change, a future starter and a
// block. The other company proves isolation.
describe('policies on a date, history, resolve and holders', () => {
  let t: TestApp
  let fx: Fixtures
  let clock: TestClock
  let recompute: ReturnType<typeof createTestRecompute>

  let coA: CompanyRef
  let coB: CompanyRef

  let pay: CategoryRef
  let apps: CategoryRef
  let holidays: CategoryRef
  let betaCategory: CategoryRef

  let monthly: Awaited<ReturnType<Fixtures['policy']>>
  let biWeekly: Awaited<ReturnType<Fixtures['policy']>>
  let figma: Awaited<ReturnType<Fixtures['policy']>>
  let slack: Awaited<ReturnType<Fixtures['policy']>>
  let usHolidays: Awaited<ReturnType<Fixtures['policy']>>
  let betaPolicy: Awaited<ReturnType<Fixtures['policy']>>

  let usBiWeekly: FxRule

  let ana: FxEmployee
  let deb: FxEmployee
  let pia: FxEmployee
  let neo: FxEmployee
  let bob: FxEmployee
  let pats: FxEmployee[]

  let hrA: FxUser
  let employeeA: FxUser
  let hrB: FxUser
  let asHrA: Caller
  let asEmployeeA: Caller
  let asHrB: Caller

  let correctionJob: FxJob
  let stored: Snapshot
  let firstDrained: number
  let correctionDrained: number

  beforeAll(async () => {
    clock = createTestClock()
    t = await createTestApp({ clock })
    fx = createFixtures(t.db, { auth: t.auth })
    recompute = createTestRecompute(t.db, clock)

    coA = await fx.company({ name: 'Alpha', slug: 'alpha-read' })
    coB = await fx.company({ name: 'Beta', slug: 'beta-read' })

    pay = await fx.category(coA, { key: 'pay_schedule', cardinality: 'one' })
    apps = await fx.category(coA, { key: 'app_access', cardinality: 'many' })
    holidays = await fx.category(coA, { key: 'holiday_calendar', cardinality: 'one' })

    monthly = await fx.policy(coA, pay, 'Monthly')
    biWeekly = await fx.policy(coA, pay, 'Bi-weekly')
    // Figma before Slack: ids sort in creation order, so the resolved many-category reads Figma first.
    figma = await fx.policy(coA, apps, 'Figma')
    slack = await fx.policy(coA, apps, 'Slack')
    usHolidays = await fx.policy(coA, holidays, 'US holidays')

    await fx.categoryDefault(coA, pay, monthly, { validFrom: '2020-01-01' })

    usBiWeekly = await fx.rule(coA, {
      name: 'US bi-weekly',
      validFrom: '2020-01-01',
      priority: 10,
      policies: [biWeekly],
      include: [[['country', 'is', 'US']]],
    })
    await fx.rule(coA, {
      name: 'Everyone Slack',
      validFrom: '2020-01-01',
      priority: null,
      policies: [slack],
      include: [[]],
    })
    await fx.rule(coA, {
      name: 'US holidays',
      validFrom: '2020-01-01',
      priority: null,
      policies: [usHolidays],
      include: [[['country', 'is', 'US']]],
    })
    await fx.rule(coA, {
      name: 'Figma from 2027',
      validFrom: '2027-01-01',
      priority: null,
      policies: [figma],
      include: [[]],
    })

    ana = await fx.employee(coA, {
      fullName: 'Ana Alvi',
      email: 'ana@alpha.test',
      versions: [{ validFrom: '2022-01-01', country: 'US' }],
    })
    deb = await fx.employee(coA, {
      fullName: 'Deb Delta',
      email: 'deb@alpha.test',
      versions: [{ validFrom: '2023-01-01', country: 'DE', state: null }],
    })
    // Pia starts as US only; the DE version is added after the first drain, so the correction job
    // below can record the real bi-weekly -> monthly change at 2025-01-01.
    pia = await fx.employee(coA, {
      fullName: 'Pia Echo',
      email: 'pia@alpha.test',
      versions: [{ validFrom: '2020-01-01', country: 'US' }],
    })
    neo = await fx.employee(coA, {
      fullName: 'Neo November',
      email: 'neo@alpha.test',
      versions: [{ validFrom: '2027-02-01', country: 'US' }],
    })

    pats = []
    const patNames = ['Pat Alpha', 'Pat Bravo', 'Pat Charlie', 'Pat Delta', 'Pat Echo']
    for (const [index, fullName] of patNames.entries()) {
      pats.push(
        await fx.employee(coA, {
          fullName,
          email: `pat.${index + 1}@alpha.test`,
          versions: [{ validFrom: '2021-01-01', country: 'US' }],
        }),
      )
    }

    bob = await fx.employee(coB, {
      fullName: 'Bob Beta',
      email: 'bob@beta.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    betaCategory = await fx.category(coB, { key: 'pay_schedule', cardinality: 'one' })
    betaPolicy = await fx.policy(coB, betaCategory, 'Beta pay')

    await fx.override(coA, {
      employeeId: ana.id,
      policyId: figma.id,
      kind: 'block',
      validFrom: '2027-01-15',
      reason: 'Figma is not approved for Ana',
    })

    hrA = await fx.user(coA, {
      email: 'hr@alpha.test',
      role: 'hr_admin',
      password: 'pw-hr-alpha-123',
    })
    employeeA = await fx.user(coA, {
      email: 'employee@alpha.test',
      role: 'employee',
      password: 'pw-employee-alpha',
    })
    hrB = await fx.user(coB, {
      email: 'hr@beta.test',
      role: 'hr_admin',
      password: 'pw-hr-beta-123',
    })

    asHrA = asUser(t.app, await signIn(t.app, hrA.email, hrA.password))
    asEmployeeA = asUser(t.app, await signIn(t.app, employeeA.email, employeeA.password))
    asHrB = asUser(t.app, await signIn(t.app, hrB.email, hrB.password))

    await fx.job(coA, {
      type: 'employees',
      ids: [ana.id, deb.id, pia.id, neo.id, ...pats.map((pat) => pat.id)],
      from: '2020-01-01',
    })
    firstDrained = await recompute.drain()

    // A change row records the rewrite a job makes against the stored rows, not a boundary inside
    // one job. Closing the US version and adding DE from 2025-01-01 makes the correction job record
    // bi-weekly -> monthly on 2025-01-01, which is what the history test reads back.
    const piaUsVersion = pia.versionIds[0]
    if (piaUsVersion === undefined) throw new Error('Pia has no version')
    const replacementId = await replaceEmployeeVersion(t.db, coA, piaUsVersion, {
      validTo: '2025-01-01',
    })
    const replacement = await getEmployeeVersionById(t.db, coA.companyId, replacementId)
    if (replacement === undefined) throw new Error('the replacement version is missing')
    const {
      id: _id,
      companyId: _companyId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...attributes
    } = replacement
    await insertEmployeeVersion(t.db, coA.companyId, {
      ...attributes,
      id: uuidv7(),
      validFrom: '2025-01-01',
      validTo: null,
      country: 'DE',
      state: null,
      supersededAt: null,
      recordedAt: START,
    })

    correctionJob = await fx.job(coA, { type: 'employees', ids: [pia.id], from: '2025-01-01' })
    correctionDrained = await recompute.drain()
    stored = await snapshot(t.db, coA.companyId)
  })

  afterAll(async () => {
    await t.close()
  })

  describe('GET /api/employees/{id}/policies', () => {
    it('reads the stored rows of an employed person in company category order', async () => {
      const res = await asHrA(`/api/employees/${ana.id}/policies?date=2026-12-06`)
      expect(res.status).toBe(200)
      const body = await bodyOf<PoliciesOnDate>(res)

      expect(firstDrained).toBe(1)
      expect(body.date).toBe('2026-12-06')
      expect(body.employeeId).toBe(ana.id)
      expect(body.employed).toBe(true)
      expect(body.computed).toBe('stored')
      expect(
        body.categories.map((category) => [category.key, category.name, category.cardinality]),
      ).toEqual([
        ['app_access', 'App access', 'many'],
        ['holiday_calendar', 'Holiday calendar', 'one'],
        ['pay_schedule', 'Pay schedule', 'one'],
      ])

      const payView = categoryOf(body, 'pay_schedule')
      expect(payView.outcome).toBe('picked')
      expect(payView.policies).toEqual([
        {
          policyId: biWeekly.id,
          name: 'Bi-weekly',
          source: 'rule',
          validFrom: '2022-01-01',
          validTo: null,
        },
      ])

      expect(names(categoryOf(body, 'app_access'))).toEqual(['Slack'])
      expect(names(categoryOf(body, 'holiday_calendar'))).toEqual(['US holidays'])
    })

    it('defaults the date to today', async () => {
      const withoutRes = await asHrA(`/api/employees/${ana.id}/policies`)
      const explicitRes = await asHrA(`/api/employees/${ana.id}/policies?date=2026-12-06`)
      expect(withoutRes.status).toBe(200)
      expect(explicitRes.status).toBe(200)

      const withoutDate = await bodyOf<PoliciesOnDate>(withoutRes)
      const explicit = await bodyOf<PoliciesOnDate>(explicitRes)

      expect(withoutDate.date).toBe('2026-12-06')
      expect(withoutDate).toEqual(explicit)
    })

    it('shows a default and a gap for a person no rule covers', async () => {
      const res = await asHrA(`/api/employees/${deb.id}/policies?date=2026-12-06`)
      expect(res.status).toBe(200)
      const body = await bodyOf<PoliciesOnDate>(res)

      expect(body.employed).toBe(true)
      expect(body.computed).toBe('stored')

      const payView = categoryOf(body, 'pay_schedule')
      expect(payView.outcome).toBe('default')
      expect(payView.policies).toEqual([
        {
          policyId: monthly.id,
          name: 'Monthly',
          source: 'default',
          validFrom: '2023-01-01',
          validTo: null,
        },
      ])
      expect(payView.reason.outcome).toBe('default')

      const holidayView = categoryOf(body, 'holiday_calendar')
      expect(holidayView.outcome).toBe('gap')
      expect(holidayView.policies).toEqual([])
      expect(holidayView.reason).toMatchObject({
        categoryId: holidays.id,
        outcome: 'gap',
        policies: [],
      })

      expect(names(categoryOf(body, 'app_access'))).toEqual(['Slack'])
    })
  })

  describe('GET /api/employees/{id}/assignment-history', () => {
    it('lists the assignments and the change that moved the person to the default', async () => {
      // The stored history the endpoint has to read back: the correction job rewrote 2025-01-01.
      expect(
        stored.changes
          .filter((change) => change.employeeId === pia.id && change.categoryId === pay.id)
          .map(({ effectiveDate, before, after }) => ({ effectiveDate, before, after })),
      ).toEqual([
        { effectiveDate: '2020-01-01', before: [], after: [biWeekly.id] },
        { effectiveDate: '2025-01-01', before: [biWeekly.id], after: [monthly.id] },
      ])

      const beforeRes = await asHrA(`/api/employees/${pia.id}/policies?date=2024-12-31`)
      expect(beforeRes.status).toBe(200)
      expect(
        policyIds(categoryOf(await bodyOf<PoliciesOnDate>(beforeRes), 'pay_schedule')),
      ).toEqual([biWeekly.id])

      const afterRes = await asHrA(`/api/employees/${pia.id}/policies?date=2025-01-01`)
      expect(afterRes.status).toBe(200)
      const after = await bodyOf<PoliciesOnDate>(afterRes)
      expect(after.computed).toBe('stored')
      const payAfter = categoryOf(after, 'pay_schedule')
      expect(payAfter.outcome).toBe('default')
      expect(payAfter.policies).toEqual([
        {
          policyId: monthly.id,
          name: 'Monthly',
          source: 'default',
          validFrom: '2025-01-01',
          validTo: null,
        },
      ])

      const res = await asHrA(`/api/employees/${pia.id}/assignment-history?categoryId=${pay.id}`)
      expect(res.status).toBe(200)
      const history = await bodyOf<AssignmentHistory>(res)

      expect(correctionDrained).toBe(1)
      expect(history.employeeId).toBe(pia.id)
      expect(
        history.assignments.map((assignment) => [
          assignment.policyId,
          assignment.policyName,
          assignment.validFrom,
          assignment.validTo,
          assignment.source,
          assignment.jobId,
        ]),
      ).toEqual([
        [monthly.id, 'Monthly', '2025-01-01', null, 'default', correctionJob.id],
        [biWeekly.id, 'Bi-weekly', '2020-01-01', '2025-01-01', 'rule', correctionJob.id],
      ])
      expect(history.assignments.every((assignment) => assignment.categoryId === pay.id)).toBe(true)

      expect(history.changes.map((change) => change.effectiveDate)).toEqual([
        '2025-01-01',
        '2020-01-01',
      ])
      expect(history.changes.every((change) => change.categoryId === pay.id)).toBe(true)
      const seqs = history.changes.map((change) => change.seq)
      expect(seqs).toEqual(seqs.toSorted((left, right) => right - left))

      const change = firstOf(history.changes)
      expect([change.before, change.after]).toEqual([[biWeekly.id], [monthly.id]])
    })

    it('lists every category of the person without a categoryId', async () => {
      const res = await asHrA(`/api/employees/${pia.id}/assignment-history`)
      expect(res.status).toBe(200)
      const all = await bodyOf<AssignmentHistory>(res)

      const storedRows = stored.rows.filter((row) => row.employeeId === pia.id)
      expect(all.assignments.map((assignment) => assignment.id).toSorted()).toEqual(
        storedRows.map((row) => row.id).toSorted(),
      )
      expect(
        [...new Set(all.assignments.map((assignment) => assignment.categoryId))].toSorted(),
      ).toEqual([apps.id, holidays.id, pay.id].toSorted())
      expect(all.changes.length).toBeGreaterThan(2)
      expect(all.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            categoryId: holidays.id,
            effectiveDate: '2025-01-01',
            before: [usHolidays.id],
            after: [],
          }),
        ]),
      )
      const seqs = all.changes.map((change) => change.seq)
      expect(seqs).toEqual(seqs.toSorted((left, right) => right - left))
    })

    it('answers 422 for a category that is not in the company', async () => {
      const res = await asHrA(`/api/employees/${pia.id}/assignment-history?categoryId=${uuidv7()}`)

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('unknown_reference')
    })
  })

  describe('future dates', () => {
    it('resolves rather than reads and lists a rule that starts in 2027', async () => {
      const res = await asHrA(`/api/employees/${ana.id}/policies?date=2027-01-10`)
      expect(res.status).toBe(200)
      const future = await bodyOf<PoliciesOnDate>(res)

      expect(future.computed).toBe('resolved')
      expect(future.employed).toBe(true)

      const appsView = categoryOf(future, 'app_access')
      expect(appsView.outcome).toBe('all_matches')
      expect(names(appsView)).toEqual(['Figma', 'Slack'])
      expect(names(categoryOf(future, 'pay_schedule'))).toEqual(['Bi-weekly'])
      expect(names(categoryOf(future, 'holiday_calendar'))).toEqual(['US holidays'])

      const resolvedPolicies = future.categories.flatMap((category) => category.policies)
      expect(resolvedPolicies).toHaveLength(4)
      expect(resolvedPolicies.every((policy) => !Object.hasOwn(policy, 'validFrom'))).toBe(true)
      expect(resolvedPolicies.every((policy) => !Object.hasOwn(policy, 'validTo'))).toBe(true)
    })

    it('drops a blocked policy from the resolved list and names it in the reason', async () => {
      const res = await asHrA(`/api/employees/${ana.id}/policies?date=2027-01-20`)
      expect(res.status).toBe(200)
      const blocked = await bodyOf<PoliciesOnDate>(res)

      expect(blocked.computed).toBe('resolved')
      const appsView = categoryOf(blocked, 'app_access')
      expect(appsView.outcome).toBe('all_matches')
      expect(appsView.reason.blocked).toEqual([figma.id])
      expect(names(appsView)).toEqual(['Slack'])
      expect(policyIds(appsView)).not.toContain(figma.id)
    })

    it('reports a person who has not started yet as not employed', async () => {
      const notYetRes = await asHrA(`/api/employees/${neo.id}/policies?date=2026-12-06`)
      expect(notYetRes.status).toBe(200)
      const notYet = await bodyOf<PoliciesOnDate>(notYetRes)

      expect(notYet.date).toBe('2026-12-06')
      expect(notYet.employeeId).toBe(neo.id)
      expect(notYet.employed).toBe(false)
      expect(notYet.computed).toBe('stored')
      expect(notYet.categories).toEqual([])

      const startedRes = await asHrA(`/api/employees/${neo.id}/policies?date=2027-02-01`)
      expect(startedRes.status).toBe(200)
      const started = await bodyOf<PoliciesOnDate>(startedRes)
      expect(started.employed).toBe(true)
      expect(started.computed).toBe('resolved')
      expect(names(categoryOf(started, 'pay_schedule'))).toEqual(['Bi-weekly'])
    })
  })

  describe('GET /api/employees/{id}/policies/{categoryId}/explain', () => {
    it('explains a stored decision with rule names and policy names', async () => {
      const res = await asHrA(`/api/employees/${ana.id}/policies/${pay.id}/explain?date=2026-12-06`)
      expect(res.status).toBe(200)
      const explain = await bodyOf<ExplainResponse>(res)

      expect(explain.date).toBe('2026-12-06')
      expect(explain.employeeId).toBe(ana.id)
      expect(explain.computed).toBe('stored')
      expect(explain.category.categoryId).toBe(pay.id)

      const candidate = firstOf(explain.category.reason.candidates)
      expect(candidate.ruleName).toBe('US bi-weekly')
      expect(candidate.policyId).toBe(biWeekly.id)
      expect(explain.rules).toEqual([
        {
          ruleVersionId: usBiWeekly.versionId,
          ruleId: usBiWeekly.ruleId,
          ruleName: 'US bi-weekly',
          version: 1,
        },
      ])
      expect(explain.policyNames).toEqual({ [biWeekly.id]: 'Bi-weekly' })
    })

    it('explains a future date on the resolved path', async () => {
      const res = await asHrA(`/api/employees/${ana.id}/policies/${pay.id}/explain?date=2027-01-10`)
      expect(res.status).toBe(200)

      expect((await bodyOf<ExplainResponse>(res)).computed).toBe('resolved')
    })

    it('answers 422 for someone not employed and 404 for an unknown category', async () => {
      const notEmployed = await asHrA(
        `/api/employees/${neo.id}/policies/${pay.id}/explain?date=2026-12-06`,
      )
      expect(notEmployed.status).toBe(422)
      expect((await problemOf(notEmployed)).code).toBe('not_employed')

      const unknown = await asHrA(`/api/employees/${ana.id}/policies/${uuidv7()}/explain`)
      expect(unknown.status).toBe(404)
      expect((await problemOf(unknown)).code).toBe('not_found')

      const foreign = await asHrA(`/api/employees/${ana.id}/policies/${betaCategory.id}/explain`)
      expect(foreign.status).toBe(404)
      expect((await problemOf(foreign)).code).toBe('not_found')
    })
  })

  describe('POST /api/resolve', () => {
    it('pages every employee of the company once, in id order, with the single-read body', async () => {
      const seen: PoliciesOnDate[] = []
      let cursor: string | null = null
      let pages = 0

      do {
        const request: ResolveRequestInput =
          cursor === null
            ? { date: '2026-12-06', limit: 3 }
            : { date: '2026-12-06', limit: 3, cursor }
        const res = await asHrA('/api/resolve', postJson(request))
        expect(res.status).toBe(200)

        const page = await bodyOf<ResolveResponse>(res)
        expect(page.items.length).toBeLessThanOrEqual(3)
        seen.push(...page.items)
        cursor = page.nextCursor
        pages += 1
      } while (cursor !== null && pages < 10)

      expect(pages).toBe(3)
      const expected = [ana.id, deb.id, pia.id, neo.id, ...pats.map((pat) => pat.id)].toSorted()
      expect(seen.map((item) => item.employeeId)).toEqual(expected)
      expect(new Set(seen.map((item) => item.employeeId)).size).toBe(expected.length)

      for (const item of seen) {
        const singleRes = await asHrA(`/api/employees/${item.employeeId}/policies?date=2026-12-06`)
        expect(singleRes.status).toBe(200)
        expect(item).toEqual(await bodyOf<PoliciesOnDate>(singleRes))
      }
    })

    it('filters by employees and categories', async () => {
      const res = await asHrA(
        '/api/resolve',
        postJson({ date: '2026-12-06', employeeIds: [ana.id, deb.id], categoryIds: [pay.id] }),
      )
      expect(res.status).toBe(200)

      const page = await bodyOf<ResolveResponse>(res)
      expect(page.items.map((item) => item.employeeId)).toEqual([ana.id, deb.id].toSorted())
      for (const item of page.items) {
        expect(item.categories.map((category) => category.categoryId)).toEqual([pay.id])
      }
      expect(page.nextCursor).toBeNull()
    })

    it('resolves a future date', async () => {
      const res = await asHrA(
        '/api/resolve',
        postJson({ date: '2027-01-10', employeeIds: [ana.id] }),
      )
      expect(res.status).toBe(200)

      const page = await bodyOf<ResolveResponse>(res)
      expect(page.items.map((item) => item.employeeId)).toEqual([ana.id])
      expect(firstOf(page.items).computed).toBe('resolved')
    })

    it('refuses malformed bodies, unknown references and a hand-made cursor', async () => {
      const malformed = await asHrA('/api/resolve', postJson({ date: 'x' }))
      expect(malformed.status).toBe(422)
      expect((await problemOf(malformed)).code).toBe('validation_error')

      const foreignEmployee = await asHrA(
        '/api/resolve',
        postJson({ date: '2026-12-06', employeeIds: [bob.id] }),
      )
      expect(foreignEmployee.status).toBe(422)
      const employeeProblem = await problemOf(foreignEmployee)
      expect(employeeProblem.code).toBe('unknown_reference')
      expect(employeeProblem.errors?.map((error) => error.path)).toContain('body.employeeIds')

      const unknownCategory = await asHrA(
        '/api/resolve',
        postJson({ date: '2026-12-06', categoryIds: [uuidv7()] }),
      )
      expect(unknownCategory.status).toBe(422)
      const categoryProblem = await problemOf(unknownCategory)
      expect(categoryProblem.code).toBe('unknown_reference')
      expect(categoryProblem.errors?.map((error) => error.path)).toContain('body.categoryIds')

      const overLimit = await asHrA('/api/resolve', postJson({ date: '2026-12-06', limit: 501 }))
      expect(overLimit.status).toBe(422)
      expect((await problemOf(overLimit)).code).toBe('validation_error')

      const extra = await asHrA('/api/resolve', postJson({ date: '2026-12-06', extra: 1 }))
      expect(extra.status).toBe(422)
      expect((await problemOf(extra)).code).toBe('validation_error')

      const badCursor = await asHrA(
        '/api/resolve',
        postJson({ date: '2026-12-06', cursor: 'garbage' }),
      )
      expect(badCursor.status).toBe(422)
      expect((await problemOf(badCursor)).code).toBe('validation_error')
    })
  })

  describe('GET /api/policies/{id}/assignments', () => {
    it('lists the stored holders sorted by full name', async () => {
      const res = await asHrA(`${holdersPathOf(biWeekly.id)}?date=2026-12-06`)
      expect(res.status).toBe(200)
      const page = await bodyOf<PolicyHolderPage>(res)

      expect(page.items.map((holder) => holder.fullName)).toEqual([
        'Ana Alvi',
        'Pat Alpha',
        'Pat Bravo',
        'Pat Charlie',
        'Pat Delta',
        'Pat Echo',
      ])
      expect(page.items.every((holder) => holder.source === 'rule')).toBe(true)
      expect(page.nextCursor).toBeNull()

      const anaHolder = firstOf(page.items)
      expect(anaHolder.employeeId).toBe(ana.id)
      expect(anaHolder.email).toBe('ana@alpha.test')
      expect(anaHolder.validFrom).toBe('2022-01-01')
      expect(anaHolder.validTo).toBeNull()

      const ids = page.items.map((holder) => holder.employeeId)
      expect(ids).not.toContain(deb.id)
      expect(ids).not.toContain(neo.id)
    })

    it('pages holders without repeating or dropping one', async () => {
      const seen: string[] = []
      let cursor: string | null = null
      let pages = 0

      do {
        const query =
          cursor === null
            ? '?date=2026-12-06&limit=2'
            : `?date=2026-12-06&limit=2&cursor=${encodeURIComponent(cursor)}`
        const res = await asHrA(`${holdersPathOf(biWeekly.id)}${query}`)
        expect(res.status).toBe(200)

        const page = await bodyOf<PolicyHolderPage>(res)
        seen.push(...page.items.map((holder) => holder.employeeId))
        cursor = page.nextCursor
        pages += 1
      } while (cursor !== null && pages < 10)

      expect(pages).toBe(3)
      expect(seen).toEqual([ana.id, ...pats.map((pat) => pat.id)])
      expect(new Set(seen).size).toBe(seen.length)
    })

    it('filters on the holder name', async () => {
      const res = await asHrA(`${holdersPathOf(biWeekly.id)}?date=2026-12-06&query=ALVI`)
      expect(res.status).toBe(200)

      const page = await bodyOf<PolicyHolderPage>(res)
      expect(page.items.map((holder) => holder.employeeId)).toEqual([ana.id])
    })

    it('includes a past holder and, on the resolved path, the future starter', async () => {
      const pastRes = await asHrA(`${holdersPathOf(biWeekly.id)}?date=2024-06-01`)
      expect(pastRes.status).toBe(200)
      const past = await bodyOf<PolicyHolderPage>(pastRes)
      const piaHolder = past.items.find((holder) => holder.employeeId === pia.id)
      if (piaHolder === undefined) throw new Error('Pia is not a holder on 2024-06-01')
      expect(piaHolder.source).toBe('rule')
      expect(piaHolder.validFrom).toBe('2020-01-01')

      const futureRes = await asHrA(`${holdersPathOf(biWeekly.id)}?date=2027-02-01`)
      expect(futureRes.status).toBe(200)
      const future = await bodyOf<PolicyHolderPage>(futureRes)
      expect(future.items.map((holder) => holder.fullName)).toEqual([
        'Ana Alvi',
        'Neo November',
        'Pat Alpha',
        'Pat Bravo',
        'Pat Charlie',
        'Pat Delta',
        'Pat Echo',
      ])
      const neoHolder = future.items.find((holder) => holder.employeeId === neo.id)
      if (neoHolder === undefined) throw new Error('Neo is not a holder on 2027-02-01')
      expect(neoHolder.fullName).toBe('Neo November')
      expect(neoHolder.source).toBe('rule')
      expect(neoHolder.validFrom).toBeUndefined()
      expect(neoHolder.validTo).toBeUndefined()
    })

    it('answers 404 for a policy of another company', async () => {
      const res = await asHrA(holdersPathOf(betaPolicy.id))

      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })
  })

  describe('errors and isolation', () => {
    it('refuses a calendar date that does not exist and a malformed employee id', async () => {
      const badDate = await asHrA(`/api/employees/${ana.id}/policies?date=2026-02-30`)
      expect(badDate.status).toBe(422)
      expect((await problemOf(badDate)).code).toBe('validation_error')

      const malformed = await asHrA('/api/employees/not-a-uuid/policies')
      expect(malformed.status).toBe(422)
      expect((await problemOf(malformed)).code).toBe('validation_error')
    })

    it('answers 404 for an unknown employee and for another company', async () => {
      const unknown = await asHrA(`/api/employees/${uuidv7()}/policies`)
      expect(unknown.status).toBe(404)
      expect((await problemOf(unknown)).code).toBe('not_found')

      const foreignEmployee = await asHrA(`/api/employees/${bob.id}/policies`)
      expect(foreignEmployee.status).toBe(404)
      expect((await problemOf(foreignEmployee)).code).toBe('not_found')

      const foreignCaller = await asHrB(`/api/employees/${ana.id}/policies`)
      expect(foreignCaller.status).toBe(404)
      expect((await problemOf(foreignCaller)).code).toBe('not_found')
    })

    it('requires a session and the HR role', async () => {
      const anonymous = await t.app.request(`/api/employees/${ana.id}/policies`)
      expect(anonymous.status).toBe(401)
      expect((await problemOf(anonymous)).code).toBe('unauthenticated')

      const asEmployee = await asEmployeeA(`/api/employees/${ana.id}/policies`)
      expect(asEmployee.status).toBe(403)
      expect((await problemOf(asEmployee)).code).toBe('forbidden')
    })
  })

  describe('reads', () => {
    it('write nothing', async () => {
      const after = await snapshot(t.db, coA.companyId)

      expect(after.rows).toEqual(stored.rows)
      expect(after.changes).toEqual(stored.changes)
    })
  })
})
