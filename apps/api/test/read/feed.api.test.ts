import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ChangeFeedPage, NoticePage, ProblemDetails } from '@foresight/contracts'
import { insertAssignmentChange } from '../../src/db/queries/assignment_changes.queries.js'
import {
  createFixtures,
  type Builders,
  type CategoryRef,
  type CompanyRef,
  type PolicyRef,
} from '../fixtures/index.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn } from '../helpers/auth.js'
import { createTestClock, type TestClock } from '../recompute/helpers.js'

type FxEmployee = Awaited<ReturnType<Builders['employee']>>
type FxUser = Awaited<ReturnType<Builders['user']>>
type Caller = (path: string) => Promise<Response>

type ChangeSpec = {
  company?: CompanyRef
  employeeId: string
  categoryId: string
  effectiveDate: string
  before?: string[]
  after?: string[]
  createdAt: Date
}

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const feedPageOf = async (res: Response): Promise<ChangeFeedPage> =>
  (await res.json()) as ChangeFeedPage

const noticesPageOf = async (res: Response): Promise<NoticePage> => (await res.json()) as NoticePage

/** One query string builder, so no test hand-writes `?` and `&`. */
const withQuery = (path: string, params: Record<string, string>): string => {
  const search = new URLSearchParams(params).toString()
  return search === '' ? path : `${path}?${search}`
}

describe('change feed and notices', () => {
  let clock: TestClock
  let t: TestApp
  let fx: Builders

  let coA: CompanyRef
  let coB: CompanyRef

  let paySchedule: CategoryRef
  let semiMonthly: PolicyRef
  let biWeekly: PolicyRef

  let betaCategory: CategoryRef
  let betaPolicy: PolicyRef

  let priya: FxEmployee
  let tom: FxEmployee
  let bob: FxEmployee

  let hrA: FxUser
  let employeeA: FxUser
  let hrB: FxUser

  let asHr: Caller
  let asEmployee: Caller
  let asHrB: Caller

  /** An instant `seconds` before the pinned clock's now. */
  const beforeNow = (seconds: number): Date => new Date(clock.now().getTime() - seconds * 1000)

  /** A change row as Recompute writes it; the test picks the instant, so the 30 s lag is visible. */
  const insertChange = async (spec: ChangeSpec) =>
    insertAssignmentChange(t.db, (spec.company ?? coA).companyId, {
      employeeId: spec.employeeId,
      categoryId: spec.categoryId,
      effectiveDate: spec.effectiveDate,
      before: spec.before ?? [],
      after: spec.after ?? [semiMonthly.id],
      jobId: null,
      causeEventId: null,
      createdAt: spec.createdAt,
      updatedAt: spec.createdAt,
    })

  const feed = async (params: Record<string, string> = {}): Promise<ChangeFeedPage> => {
    const res = await asHr(withQuery('/api/assignment-changes', params))
    expect(res.status).toBe(200)
    return feedPageOf(res)
  }

  /** A consumer keeps its cursor across polls, exactly like the relay that will read this feed. */
  const feedConsumer = (params: Record<string, string> = {}) => {
    let cursor = '0'
    return {
      poll: async (): Promise<ChangeFeedPage> => {
        const page = await feed({ ...params, cursor })
        cursor = page.nextCursor
        return page
      },
    }
  }

  const notices = async (params: Record<string, string> = {}): Promise<NoticePage> => {
    const res = await asHr(withQuery('/api/notices', params))
    expect(res.status).toBe(200)
    return noticesPageOf(res)
  }

  beforeAll(async () => {
    clock = createTestClock()
    t = await createTestApp({ clock })
    fx = createFixtures(t.db, { auth: t.auth })

    coA = await fx.company({ name: 'Alpha', slug: 'alpha' })
    coB = await fx.company({ name: 'Beta', slug: 'beta' })

    paySchedule = await fx.category(coA, {
      key: 'pay_schedule',
      name: 'Pay schedule',
      cardinality: 'one',
    })
    semiMonthly = await fx.policy(coA, paySchedule, 'California semi-monthly')
    biWeekly = await fx.policy(coA, paySchedule, 'US bi-weekly')

    betaCategory = await fx.category(coB, {
      key: 'pay_schedule',
      name: 'Beta pay',
      cardinality: 'one',
    })
    betaPolicy = await fx.policy(coB, betaCategory, 'Beta monthly')

    priya = await fx.employee(coA, {
      fullName: 'Priya Patel',
      email: 'priya@a.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    tom = await fx.employee(coA, {
      fullName: 'Tom Torres',
      email: 'tom@a.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    bob = await fx.employee(coB, {
      fullName: 'Bob Beta',
      email: 'bob@b.test',
      versions: [{ validFrom: '2024-01-01' }],
    })

    hrA = await fx.user(coA, { email: 'hr@a.test', role: 'hr_admin', password: 'pw-hr-a-123456' })
    employeeA = await fx.user(coA, {
      email: 'employee@a.test',
      role: 'employee',
      password: 'pw-emp-a-1234',
    })
    hrB = await fx.user(coB, { email: 'hr@b.test', role: 'hr_admin', password: 'pw-hr-b-123456' })

    asHr = asUser(t.app, await signIn(t.app, hrA.email, hrA.password))
    asEmployee = asUser(t.app, await signIn(t.app, employeeA.email, employeeA.password))
    asHrB = asUser(t.app, await signIn(t.app, hrB.email, hrB.password))
    // Migrating a fresh PGlite database dominates this hook; the 30 s default is too tight when
    // the whole suite runs in parallel.
  }, 120_000)

  afterAll(async () => {
    await t.close()
  })

  describe('GET /api/assignment-changes', () => {
    // F1, first on purpose: it asserts the whole company feed is empty, so it needs the database
    // as beforeAll left it. Every later case inserts rows of its own.
    it('holds a row back for 30 s and serves it once the window has passed', async () => {
      const createdAt = beforeNow(10)
      const lagging = await insertChange({
        employeeId: priya.id,
        categoryId: paySchedule.id,
        effectiveDate: '2026-11-15',
        before: [],
        after: [semiMonthly.id],
        createdAt,
      })

      const held = await feed()
      expect(held.items).toEqual([])
      expect(held.nextCursor).toBe('0')

      clock.advance(31_000)

      const visible = await feed()
      expect(visible.items).toEqual([
        {
          seq: lagging.seq,
          employeeId: priya.id,
          categoryId: paySchedule.id,
          effectiveDate: '2026-11-15',
          before: [],
          after: [semiMonthly.id],
          createdAt: createdAt.toISOString(),
        },
      ])
      expect(visible.nextCursor).toBe(String(lagging.seq))
    })

    // F1's other half: a row whose transaction committed after a later one must not be skipped.
    it('never skips a row that sits behind an older, still hidden one', async () => {
      const category = await fx.category(coA, { key: 'skip_probe', cardinality: 'many' })
      const employee = await fx.employee(coA, {
        fullName: 'Sena Skip',
        versions: [{ validFrom: '2024-01-01' }],
      })

      // r3 is inserted last but was written first (a long transaction): its instant is old while
      // r2, inserted before it, is still inside the 30 s window.
      const r1 = await insertChange({
        employeeId: employee.id,
        categoryId: category.id,
        effectiveDate: '2026-11-16',
        after: [semiMonthly.id],
        createdAt: beforeNow(60),
      })
      const r2 = await insertChange({
        employeeId: employee.id,
        categoryId: category.id,
        effectiveDate: '2026-11-17',
        after: [biWeekly.id],
        createdAt: beforeNow(10),
      })
      const r3 = await insertChange({
        employeeId: employee.id,
        categoryId: category.id,
        effectiveDate: '2026-11-18',
        after: [semiMonthly.id],
        createdAt: beforeNow(60),
      })

      const relay = feedConsumer({ employeeId: employee.id })

      const first = await relay.poll()
      expect(first.items.map((item) => item.seq)).toEqual([r1.seq])
      expect(first.nextCursor).toBe(String(r1.seq))

      const stuck = await relay.poll()
      expect(stuck.items).toEqual([])
      expect(stuck.nextCursor).toBe(String(r1.seq))

      clock.advance(31_000)

      const released = await relay.poll()
      expect(released.items.map((item) => item.seq)).toEqual([r2.seq, r3.seq])
      expect(released.nextCursor).toBe(String(r3.seq))

      const collected = [...first.items, ...stuck.items, ...released.items].map((item) => item.seq)
      expect(collected).toEqual([r1.seq, r2.seq, r3.seq])
      expect(new Set(collected).size).toBe(collected.length)
    })

    it('pages with limit and cursor, every row exactly once and ascending', async () => {
      const category = await fx.category(coA, { key: 'feed_paging', cardinality: 'many' })

      // Tom has no change rows of his own, so this walk sees only the five written below.
      const seqs: number[] = []
      for (const day of ['01', '02', '03', '04', '05']) {
        const row = await insertChange({
          employeeId: tom.id,
          categoryId: category.id,
          effectiveDate: `2026-11-${day}`,
          createdAt: beforeNow(120),
        })
        seqs.push(row.seq)
      }

      const seen: number[] = []
      let cursor = '0'
      let polls = 0
      let last = await feed({ employeeId: tom.id, limit: '2', cursor })
      while (last.items.length > 0 && polls < 10) {
        seen.push(...last.items.map((item) => item.seq))
        cursor = last.nextCursor
        polls += 1
        last = await feed({ employeeId: tom.id, limit: '2', cursor })
      }

      expect(seen).toEqual(seqs)
      expect(new Set(seen).size).toBe(seen.length)
      expect(last.items).toEqual([])
      expect(last.nextCursor).toBe(String(seen.at(-1)))
    })

    it('filters by category and by employee', async () => {
      const paidCategory = await fx.category(coA, { key: 'filter_paid', cardinality: 'one' })
      const otherCategory = await fx.category(coA, { key: 'filter_other', cardinality: 'many' })
      const paidPolicy = await fx.policy(coA, paidCategory, 'Filter paid policy')
      const otherPolicy = await fx.policy(coA, otherCategory, 'Filter other policy')
      const paidEmployee = await fx.employee(coA, {
        fullName: 'Fay Filter',
        versions: [{ validFrom: '2024-01-01' }],
      })
      const otherEmployee = await fx.employee(coA, {
        fullName: 'Oli Other',
        versions: [{ validFrom: '2024-01-01' }],
      })

      const paidRow = await insertChange({
        employeeId: paidEmployee.id,
        categoryId: paidCategory.id,
        effectiveDate: '2026-11-20',
        after: [paidPolicy.id],
        createdAt: beforeNow(90),
      })
      const otherRowOne = await insertChange({
        employeeId: otherEmployee.id,
        categoryId: otherCategory.id,
        effectiveDate: '2026-11-21',
        after: [otherPolicy.id],
        createdAt: beforeNow(90),
      })
      const otherRowTwo = await insertChange({
        employeeId: otherEmployee.id,
        categoryId: otherCategory.id,
        effectiveDate: '2026-11-22',
        after: [paidPolicy.id],
        createdAt: beforeNow(90),
      })

      const byCategory = await feed({ categoryId: paidCategory.id })
      expect(byCategory.items.map((item) => item.seq)).toEqual([paidRow.seq])
      expect(byCategory.items.every((item) => item.categoryId === paidCategory.id)).toBe(true)

      const otherByCategory = await feed({ categoryId: otherCategory.id })
      expect(otherByCategory.items.map((item) => item.seq)).toEqual([
        otherRowOne.seq,
        otherRowTwo.seq,
      ])

      const byEmployee = await feed({ employeeId: otherEmployee.id })
      expect(byEmployee.items.map((item) => item.seq)).toEqual([otherRowOne.seq, otherRowTwo.seq])
      expect(byEmployee.items.every((item) => item.employeeId === otherEmployee.id)).toBe(true)
    })

    it('refuses bad input with 422, no session with 401 and the employee role with 403', async () => {
      const badCursor = await asHr('/api/assignment-changes?cursor=abc')
      expect(badCursor.status).toBe(422)
      const cursorProblem = await problemOf(badCursor)
      expect(cursorProblem.code).toBe('validation_error')
      expect(cursorProblem.errors?.map((error) => error.path)).toContain('query.cursor')

      const badLimit = await asHr('/api/assignment-changes?limit=501')
      expect(badLimit.status).toBe(422)
      const limitProblem = await problemOf(badLimit)
      expect(limitProblem.code).toBe('validation_error')
      expect(limitProblem.errors?.map((error) => error.path)).toContain('query.limit')

      const unknown = await asHr('/api/assignment-changes?foo=1')
      expect(unknown.status).toBe(422)
      expect((await problemOf(unknown)).code).toBe('validation_error')

      const anonymous = await t.app.request('/api/assignment-changes')
      expect(anonymous.status).toBe(401)
      expect((await problemOf(anonymous)).code).toBe('unauthenticated')

      const forbidden = await asEmployee('/api/assignment-changes')
      expect(forbidden.status).toBe(403)
      expect((await problemOf(forbidden)).code).toBe('forbidden')
    })

    it('never shows another company changes', async () => {
      const betaRow = await insertChange({
        company: coB,
        employeeId: bob.id,
        categoryId: betaCategory.id,
        effectiveDate: '2026-11-23',
        after: [betaPolicy.id],
        createdAt: beforeNow(150),
      })

      const alpha = await feed({ limit: '500' })
      expect(alpha.items.length).toBeGreaterThan(0)
      expect(alpha.items.map((item) => item.seq)).not.toContain(betaRow.seq)
      expect(alpha.items.every((item) => item.employeeId !== bob.id)).toBe(true)

      const betaResponse = await asHrB('/api/assignment-changes')
      expect(betaResponse.status).toBe(200)
      const beta = await feedPageOf(betaResponse)
      expect(beta.items.map((item) => item.seq)).toEqual([betaRow.seq])
    })

    it('answers the same request with the same page', async () => {
      const first = await feed({ limit: '5' })
      const second = await feed({ limit: '5' })

      expect(first.items.length).toBe(5)
      expect(first).toEqual(second)
    })
  })

  describe('GET /api/notices', () => {
    it('serves that date notices with no lag, with names, and pages to a null cursor', async () => {
      const shiftCategory = await fx.category(coA, {
        key: 'notice_shift',
        name: 'Notice shift',
        cardinality: 'one',
      })
      const rotaCategory = await fx.category(coA, {
        key: 'notice_rota',
        name: 'Notice rota',
        cardinality: 'many',
      })
      const oldShift = await fx.policy(coA, shiftCategory, 'Old shift policy')
      const newShift = await fx.policy(coA, shiftCategory, 'New shift policy')
      const rotaPolicy = await fx.policy(coA, rotaCategory, 'Rota policy')

      const nora = await fx.employee(coA, {
        fullName: 'Nora Notice',
        versions: [{ validFrom: '2024-01-01' }],
      })
      const noel = await fx.employee(coA, {
        fullName: 'Noel Notice',
        versions: [{ validFrom: '2024-01-01' }],
      })

      // Written an instant ago: notices carry no 30 s lag, unlike the change feed.
      const todayOne = await insertChange({
        employeeId: nora.id,
        categoryId: shiftCategory.id,
        effectiveDate: '2026-12-06',
        before: [oldShift.id],
        after: [newShift.id],
        createdAt: clock.now(),
      })
      const todayTwo = await insertChange({
        employeeId: noel.id,
        categoryId: rotaCategory.id,
        effectiveDate: '2026-12-06',
        before: [],
        after: [rotaPolicy.id],
        createdAt: clock.now(),
      })
      const yesterday = await insertChange({
        employeeId: nora.id,
        categoryId: shiftCategory.id,
        effectiveDate: '2026-12-05',
        before: [],
        after: [oldShift.id],
        createdAt: beforeNow(300),
      })

      const today = await notices()
      expect(today.date).toBe('2026-12-06')
      expect(today.items).toEqual([
        {
          seq: todayOne.seq,
          employeeId: nora.id,
          fullName: 'Nora Notice',
          categoryId: shiftCategory.id,
          categoryName: 'Notice shift',
          effectiveDate: '2026-12-06',
          before: [{ policyId: oldShift.id, name: 'Old shift policy' }],
          after: [{ policyId: newShift.id, name: 'New shift policy' }],
          createdAt: todayOne.createdAt.toISOString(),
        },
        {
          seq: todayTwo.seq,
          employeeId: noel.id,
          fullName: 'Noel Notice',
          categoryId: rotaCategory.id,
          categoryName: 'Notice rota',
          effectiveDate: '2026-12-06',
          before: [],
          after: [{ policyId: rotaPolicy.id, name: 'Rota policy' }],
          createdAt: todayTwo.createdAt.toISOString(),
        },
      ])

      const past = await notices({ date: '2026-12-05' })
      expect(past.date).toBe('2026-12-05')
      expect(past.items).toEqual([
        {
          seq: yesterday.seq,
          employeeId: nora.id,
          fullName: 'Nora Notice',
          categoryId: shiftCategory.id,
          categoryName: 'Notice shift',
          effectiveDate: '2026-12-05',
          before: [],
          after: [{ policyId: oldShift.id, name: 'Old shift policy' }],
          createdAt: yesterday.createdAt.toISOString(),
        },
      ])

      // One row per page: every row once, in seq order, and the last page closes the walk.
      const seen: number[] = []
      let cursor: string | null = null
      let polls = 0
      do {
        const page = await notices(cursor === null ? { limit: '1' } : { limit: '1', cursor })
        seen.push(...page.items.map((item) => item.seq))
        cursor = page.nextCursor
        polls += 1
      } while (cursor !== null && polls < 10)

      expect(seen).toEqual([todayOne.seq, todayTwo.seq])
      expect(new Set(seen).size).toBe(seen.length)
      expect(cursor).toBeNull()
    })

    it('refuses a malformed date with 422', async () => {
      const badDate = await asHr('/api/notices?date=bad')
      expect(badDate.status).toBe(422)
      const problem = await problemOf(badDate)
      expect(problem.code).toBe('validation_error')
      expect(problem.errors?.map((error) => error.path)).toContain('query.date')
    })
  })
})
