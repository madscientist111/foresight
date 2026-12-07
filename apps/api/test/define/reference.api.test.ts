import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type {
  Category,
  Department,
  DepartmentPage,
  Group,
  Policy,
  PolicyPage,
  ProblemDetails,
  RuleFieldList,
  WorkLocation,
  WorkLocationPage,
} from '@foresight/contracts'
import { listEventsForEntity } from '../../src/db/queries/events.queries.js'
import { recomputeJobs } from '../../src/db/schema/index.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn } from '../helpers/auth.js'
import {
  createFixtures,
  type Builders,
  type CategoryRef,
  type CompanyRef,
} from '../fixtures/index.js'

type FxUser = Awaited<ReturnType<Builders['user']>>
type Caller = ReturnType<typeof asUser>

const bodyOf = async <T>(res: Response): Promise<T> => (await res.json()) as T

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const post: RequestInit = { method: 'POST' }

const cursorQuery = (base: string, cursor: string | null): string =>
  cursor === null ? base : `${base}&cursor=${encodeURIComponent(cursor)}`

describe('reference data routes', () => {
  let t: TestApp
  let fx: Builders
  let coA: CompanyRef
  let coB: CompanyRef
  let hrA: FxUser
  let employeeA: FxUser
  let hrB: FxUser
  let asHrA: Caller
  let asEmployeeA: Caller
  let asHrB: Caller

  let payCategory: CategoryRef
  let benefitsCategory: CategoryRef
  let foreignCategory: CategoryRef

  const eventsOf = (co: CompanyRef, entityType: string, entityId: string) =>
    listEventsForEntity(t.db, co.companyId, entityType, entityId)

  const jobCount = async (co: CompanyRef): Promise<number> =>
    (
      await t.db
        .select({ id: recomputeJobs.id })
        .from(recomputeJobs)
        .where(eq(recomputeJobs.companyId, co.companyId))
    ).length

  beforeAll(async () => {
    t = await createTestApp()
    fx = createFixtures(t.db, { auth: t.auth })

    coA = await fx.company({ name: 'Alpha', slug: 'alpha-ref' })
    coB = await fx.company({ name: 'Beta', slug: 'beta-ref' })

    hrA = await fx.user(coA, {
      email: 'hr-a@alpha.test',
      role: 'hr_admin',
      password: 'pw-hr-a-123456',
    })
    employeeA = await fx.user(coA, {
      email: 'employee-a@alpha.test',
      role: 'employee',
      password: 'pw-employee-a-123456',
    })
    hrB = await fx.user(coB, {
      email: 'hr-b@beta.test',
      role: 'hr_admin',
      password: 'pw-hr-b-123456',
    })

    asHrA = asUser(t.app, await signIn(t.app, hrA.email, hrA.password))
    asEmployeeA = asUser(t.app, await signIn(t.app, employeeA.email, employeeA.password))
    asHrB = asUser(t.app, await signIn(t.app, hrB.email, hrB.password))

    payCategory = await fx.category(coA, { key: 'pay_schedule', cardinality: 'one' })
    benefitsCategory = await fx.category(coA, { key: 'benefits', cardinality: 'many' })
    foreignCategory = await fx.category(coB, { key: 'pay_schedule', cardinality: 'one' })
  })

  afterAll(async () => {
    await t.close()
  })

  describe('departments', () => {
    it('adds a department, records the event and queues no job', async () => {
      const res = await asHrA('/api/departments', postJson({ name: 'Engineering' }))
      expect(res.status).toBe(201)

      const department = await bodyOf<Department>(res)
      expect(department.name).toBe('Engineering')
      expect(department.archivedAt).toBeNull()
      expect(department.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      )

      const events = await eventsOf(coA, 'department', department.id)
      expect(events).toHaveLength(1)
      expect(events[0]?.action).toBe('department.created')
      expect(events[0]?.entityType).toBe('department')
      expect(events[0]?.before).toBeNull()
      expect(events[0]?.after).toEqual(department)

      expect(await jobCount(coA)).toBe(0)
    })

    it('refuses an empty name and an unknown body key', async () => {
      const empty = await asHrA('/api/departments', postJson({ name: '   ' }))
      expect(empty.status).toBe(422)
      const emptyProblem = await problemOf(empty)
      expect(emptyProblem.code).toBe('validation_error')
      expect(emptyProblem.errors?.[0]?.path).toBe('body.name')

      const unknown = await asHrA('/api/departments', postJson({ name: 'Ops', colour: 'red' }))
      expect(unknown.status).toBe(422)
      expect((await problemOf(unknown)).code).toBe('validation_error')
    })

    it('refuses a duplicate live name, on the first and the repeated attempt', async () => {
      const first = await asHrA('/api/departments', postJson({ name: 'Finance Ops' }))
      expect(first.status).toBe(201)

      const second = await asHrA('/api/departments', postJson({ name: 'Finance Ops' }))
      expect(second.status).toBe(409)
      expect((await problemOf(second)).code).toBe('duplicate')

      const third = await asHrA('/api/departments', postJson({ name: 'Finance Ops' }))
      expect(third.status).toBe(409)
      expect((await problemOf(third)).code).toBe('duplicate')
    })

    it('finds a department with a case-insensitive keyword', async () => {
      const created = await asHrA('/api/departments', postJson({ name: 'Keyword Search Team' }))
      expect(created.status).toBe(201)
      const department = await bodyOf<Department>(created)

      const res = await asHrA('/api/departments?query=KEYWORD%20sEARCH')
      expect(res.status).toBe(200)
      const page = await bodyOf<DepartmentPage>(res)
      expect(page.items.map((item) => item.id)).toEqual([department.id])
    })

    it('walks the list one row at a time without skipping or repeating', async () => {
      for (const name of ['Paging One', 'Paging Two', 'Paging Three']) {
        expect((await asHrA('/api/departments', postJson({ name }))).status).toBe(201)
      }

      const names: string[] = []
      const ids = new Set<string>()
      let cursor: string | null = null
      let pages = 0

      for (; pages < 10; pages += 1) {
        const res = await asHrA(`/api/departments?${cursorQuery('limit=1&query=Paging', cursor)}`)
        expect(res.status).toBe(200)
        const page = await bodyOf<DepartmentPage>(res)
        expect(page.items.length).toBeLessThanOrEqual(1)
        for (const item of page.items) {
          names.push(item.name)
          ids.add(item.id)
        }
        cursor = page.nextCursor
        if (cursor === null) break
      }

      expect(names).toEqual(['Paging One', 'Paging Three', 'Paging Two'])
      expect(ids.size).toBe(3)
      expect(pages).toBeLessThan(10)
    })

    it('walks the same list backwards with sortOrder=desc', async () => {
      const firstPage = await bodyOf<DepartmentPage>(
        await asHrA('/api/departments?limit=1&query=Paging&sortOrder=desc'),
      )
      expect(firstPage.items.map((item) => item.name)).toEqual(['Paging Two'])

      const names: string[] = []
      let cursor = firstPage.nextCursor
      while (cursor !== null) {
        const res = await asHrA(
          `/api/departments?${cursorQuery('limit=1&query=Paging&sortOrder=desc', cursor)}`,
        )
        const page = await bodyOf<DepartmentPage>(res)
        names.push(...page.items.map((item) => item.name))
        cursor = page.nextCursor
      }

      expect(names).toEqual(['Paging Three', 'Paging One'])
    })

    it('refuses a limit above the maximum and an unknown query parameter', async () => {
      expect((await asHrA('/api/departments?limit=501')).status).toBe(422)
      expect((await asHrA('/api/departments?colour=red')).status).toBe(422)
      expect((await asHrA('/api/departments?sortOrder=sideways')).status).toBe(422)
    })

    it('archives once, keeps the repeat a no-op and hides archived rows by default', async () => {
      const created = await bodyOf<Department>(
        await asHrA('/api/departments', postJson({ name: 'Archive Me' })),
      )

      const live = await bodyOf<DepartmentPage>(await asHrA('/api/departments?query=Archive%20Me'))
      expect(live.items.map((item) => item.id)).toEqual([created.id])

      const archived = await asHrA(`/api/departments/${created.id}/archive`, post)
      expect(archived.status).toBe(200)
      const archivedBody = await bodyOf<Department>(archived)
      expect(archivedBody.archivedAt).not.toBeNull()

      const repeat = await asHrA(`/api/departments/${created.id}/archive`, post)
      expect(repeat.status).toBe(200)
      expect(await bodyOf<Department>(repeat)).toEqual(archivedBody)

      const events = await eventsOf(coA, 'department', created.id)
      expect(events.map((event) => event.action)).toEqual([
        'department.created',
        'department.archived',
      ])
      expect(events[1]?.before).toEqual(created)
      expect(events[1]?.after).toEqual(archivedBody)

      const hidden = await bodyOf<DepartmentPage>(
        await asHrA('/api/departments?query=Archive%20Me'),
      )
      expect(hidden.items).toEqual([])

      const withArchived = await bodyOf<DepartmentPage>(
        await asHrA('/api/departments?query=Archive%20Me&includeArchived=true'),
      )
      expect(withArchived.items.map((item) => item.id)).toEqual([created.id])
    })

    it('allows the same name again once the old row is archived', async () => {
      const res = await asHrA('/api/departments', postJson({ name: 'Archive Me' }))
      expect(res.status).toBe(201)
    })

    it('keeps another company out of the rows and the archives', async () => {
      const created = await bodyOf<Department>(
        await asHrA('/api/departments', postJson({ name: 'Alpha Only' })),
      )

      const foreign = await asHrB(`/api/departments/${created.id}/archive`, post)
      expect(foreign.status).toBe(404)
      expect((await problemOf(foreign)).code).toBe('not_found')

      const list = await bodyOf<DepartmentPage>(await asHrB('/api/departments?query=Alpha%20Only'))
      expect(list.items).toEqual([])

      expect((await asHrB('/api/departments', postJson({ name: 'Alpha Only' }))).status).toBe(201)
    })

    it('needs a session to read and an HR role to write', async () => {
      expect((await t.app.request('/api/departments')).status).toBe(401)

      const asEmployee = await asEmployeeA('/api/departments', postJson({ name: 'Employee Made' }))
      expect(asEmployee.status).toBe(403)
      expect((await problemOf(asEmployee)).code).toBe('forbidden')
    })
  })

  describe('work locations', () => {
    it('adds a location with country and state', async () => {
      const res = await asHrA(
        '/api/work-locations',
        postJson({ name: 'London Hub', country: 'GB', state: 'Greater London' }),
      )
      expect(res.status).toBe(201)

      const location = await bodyOf<WorkLocation>(res)
      expect(location).toMatchObject({
        name: 'London Hub',
        country: 'GB',
        state: 'Greater London',
        archivedAt: null,
      })

      const events = await eventsOf(coA, 'work_location', location.id)
      expect(events.map((event) => event.action)).toEqual(['work_location.created'])
      expect(events[0]?.after).toEqual(location)
    })

    it('refuses a country that is not two upper-case letters', async () => {
      const res = await asHrA('/api/work-locations', postJson({ name: 'Nowhere', country: 'usa' }))
      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('validation_error')
      expect(problem.errors?.[0]?.path).toBe('body.country')
    })

    it('refuses a duplicate live name', async () => {
      const res = await asHrA(
        '/api/work-locations',
        postJson({ name: 'London Hub', country: 'GB' }),
      )
      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('duplicate')
    })

    it('filters the list by country', async () => {
      expect(
        (
          await asHrA(
            '/api/work-locations',
            postJson({ name: 'Austin Office', country: 'US', state: 'TX' }),
          )
        ).status,
      ).toBe(201)

      const res = await asHrA('/api/work-locations?country=GB')
      expect(res.status).toBe(200)
      const page = await bodyOf<WorkLocationPage>(res)
      expect(page.items.length).toBeGreaterThan(0)
      expect(page.items.every((item) => item.country === 'GB')).toBe(true)
      expect(page.items.map((item) => item.name)).toContain('London Hub')
    })

    it('archives a location and records one event', async () => {
      const created = await bodyOf<WorkLocation>(
        await asHrA('/api/work-locations', postJson({ name: 'Archive Office', country: 'US' })),
      )

      const archived = await asHrA(`/api/work-locations/${created.id}/archive`, post)
      expect(archived.status).toBe(200)
      const archivedBody = await bodyOf<WorkLocation>(archived)
      expect(archivedBody.archivedAt).not.toBeNull()

      const repeat = await asHrA(`/api/work-locations/${created.id}/archive`, post)
      expect(repeat.status).toBe(200)

      const events = await eventsOf(coA, 'work_location', created.id)
      expect(events.map((event) => event.action)).toEqual([
        'work_location.created',
        'work_location.archived',
      ])
      expect(events[1]?.after).toEqual(archivedBody)
    })
  })

  describe('groups', () => {
    it('adds a group and records the event', async () => {
      const res = await asHrA('/api/groups', postJson({ name: 'Engineers' }))
      expect(res.status).toBe(201)

      const group = await bodyOf<Group>(res)
      expect(group).toMatchObject({ name: 'Engineers', archivedAt: null })

      const events = await eventsOf(coA, 'group', group.id)
      expect(events.map((event) => event.action)).toEqual(['group.created'])
    })

    it('refuses a duplicate live name', async () => {
      const res = await asHrA('/api/groups', postJson({ name: 'Engineers' }))
      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('duplicate')
    })

    it('archives a group once, even when asked twice', async () => {
      const created = await bodyOf<Group>(await asHrA('/api/groups', postJson({ name: 'Leavers' })))

      const archived = await asHrA(`/api/groups/${created.id}/archive`, post)
      expect(archived.status).toBe(200)
      expect((await bodyOf<Group>(archived)).archivedAt).not.toBeNull()

      const repeat = await asHrA(`/api/groups/${created.id}/archive`, post)
      expect(repeat.status).toBe(200)

      const events = await eventsOf(coA, 'group', created.id)
      expect(events.map((event) => event.action)).toEqual(['group.created', 'group.archived'])
    })
  })

  describe('categories', () => {
    it('adds a category and records the event', async () => {
      const res = await asHrA(
        '/api/categories',
        postJson({ key: 'device', name: 'Device', cardinality: 'many' }),
      )
      expect(res.status).toBe(201)

      const category = await bodyOf<Category>(res)
      expect(category).toMatchObject({ key: 'device', name: 'Device', cardinality: 'many' })
      expect(category).not.toHaveProperty('archivedAt')

      const events = await eventsOf(coA, 'category', category.id)
      expect(events.map((event) => event.action)).toEqual(['category.created'])
      expect(events[0]?.after).toEqual(category)
    })

    it('refuses a duplicate key', async () => {
      const res = await asHrA(
        '/api/categories',
        postJson({ key: 'device', name: 'Gadget', cardinality: 'one' }),
      )
      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('duplicate')
    })

    it('refuses a key that is not a lower-case identifier', async () => {
      const res = await asHrA(
        '/api/categories',
        postJson({ key: 'Pay Schedule', name: 'Pay schedule', cardinality: 'one' }),
      )
      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('validation_error')
      expect(problem.errors?.[0]?.path).toBe('body.key')
    })

    it('lists the categories sorted by key', async () => {
      const res = await asHrA('/api/categories')
      expect(res.status).toBe(200)
      const page = await bodyOf<{ items: Category[]; nextCursor: string | null }>(res)
      const keys = page.items.map((item) => item.key)
      expect(keys).toEqual(keys.toSorted())
      expect(keys).toContain('device')
      expect(keys).toContain('pay_schedule')
    })
  })

  describe('policies', () => {
    it('adds a policy to a category of the caller company and records the event', async () => {
      const res = await asHrA(
        '/api/policies',
        postJson({ categoryId: payCategory.id, name: 'Semi-monthly' }),
      )
      expect(res.status).toBe(201)

      const policy = await bodyOf<Policy>(res)
      expect(policy).toMatchObject({
        categoryId: payCategory.id,
        name: 'Semi-monthly',
        config: {},
        archivedAt: null,
      })

      const events = await eventsOf(coA, 'policy', policy.id)
      expect(events.map((event) => event.action)).toEqual(['policy.created'])
      expect(events[0]?.after).toEqual(policy)
      expect(await jobCount(coA)).toBe(0)
    })

    it('refuses a category of another company', async () => {
      const res = await asHrA(
        '/api/policies',
        postJson({ categoryId: foreignCategory.id, name: 'Foreign Pay' }),
      )
      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('unknown_reference')
      expect(problem.errors?.[0]?.path).toBe('body.categoryId')
    })

    it('refuses a duplicate name in the same category but allows it in another one', async () => {
      const duplicate = await asHrA(
        '/api/policies',
        postJson({ categoryId: payCategory.id, name: 'Semi-monthly' }),
      )
      expect(duplicate.status).toBe(409)
      expect((await problemOf(duplicate)).code).toBe('duplicate')

      const elsewhere = await asHrA(
        '/api/policies',
        postJson({ categoryId: benefitsCategory.id, name: 'Semi-monthly' }),
      )
      expect(elsewhere.status).toBe(201)
    })

    it('filters the list by category and keyword', async () => {
      expect(
        (
          await asHrA(
            '/api/policies',
            postJson({ categoryId: payCategory.id, name: 'Filtered Monthly' }),
          )
        ).status,
      ).toBe(201)

      const res = await asHrA(`/api/policies?categoryId=${payCategory.id}&query=filtered`)
      expect(res.status).toBe(200)
      const page = await bodyOf<PolicyPage>(res)
      expect(page.items.map((item) => item.name)).toEqual(['Filtered Monthly'])
      expect(page.items.every((item) => item.categoryId === payCategory.id)).toBe(true)
    })

    it('archives an unused policy once and keeps the repeat a no-op', async () => {
      const created = await bodyOf<Policy>(
        await asHrA('/api/policies', postJson({ categoryId: benefitsCategory.id, name: 'Unused' })),
      )

      const archived = await asHrA(`/api/policies/${created.id}/archive`, post)
      expect(archived.status).toBe(200)
      const archivedBody = await bodyOf<Policy>(archived)
      expect(archivedBody.archivedAt).not.toBeNull()

      const repeat = await asHrA(`/api/policies/${created.id}/archive`, post)
      expect(repeat.status).toBe(200)

      const events = await eventsOf(coA, 'policy', created.id)
      expect(events.map((event) => event.action)).toEqual(['policy.created', 'policy.archived'])
    })

    it('refuses to archive a policy a live rule version uses', async () => {
      const category = await fx.category(coA, { key: 'live_rule_pay', cardinality: 'one' })
      const policy = await fx.policy(coA, category, 'Rule Pay')
      await fx.rule(coA, {
        name: 'Live rule',
        validFrom: '2026-01-01',
        priority: 10,
        policies: [policy],
        include: [[]],
      })

      const res = await asHrA(`/api/policies/${policy.id}/archive`, post)
      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('policy_in_use')

      const live = await bodyOf<PolicyPage>(await asHrA('/api/policies?query=Rule%20Pay'))
      expect(live.items.map((item) => item.archivedAt)).toEqual([null])
    })

    it('archives a policy a rule version stopped using before today', async () => {
      const category = await fx.category(coA, { key: 'ended_rule_pay', cardinality: 'one' })
      const policy = await fx.policy(coA, category, 'Ended Rule Pay')
      await fx.rule(coA, {
        name: 'Ended rule',
        validFrom: '2025-01-01',
        validTo: '2026-01-01',
        priority: 10,
        policies: [policy],
        include: [[]],
      })

      const res = await asHrA(`/api/policies/${policy.id}/archive`, post)
      expect(res.status).toBe(200)
      expect((await bodyOf<Policy>(res)).archivedAt).not.toBeNull()
    })

    it('refuses to archive a policy a current pin uses', async () => {
      const category = await fx.category(coA, { key: 'pinned_pay', cardinality: 'one' })
      const policy = await fx.policy(coA, category, 'Pinned Pay')
      const employee = await fx.employee(coA, {
        fullName: 'Pinned Person',
        versions: [{ validFrom: '2024-01-01' }],
      })
      await fx.override(coA, {
        employeeId: employee.id,
        policyId: policy.id,
        kind: 'pin',
        validFrom: '2026-01-01',
        reason: 'test',
      })

      const res = await asHrA(`/api/policies/${policy.id}/archive`, post)
      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('policy_in_use')
    })

    it('refuses to archive a policy a current category default uses', async () => {
      const category = await fx.category(coA, { key: 'defaulted_pay', cardinality: 'one' })
      const policy = await fx.policy(coA, category, 'Defaulted Pay')
      await fx.categoryDefault(coA, category, policy, { validFrom: '2026-01-01' })

      const res = await asHrA(`/api/policies/${policy.id}/archive`, post)
      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('policy_in_use')
    })
  })

  describe('rule fields', () => {
    it('lists the whole catalogue in order with operators, values and lookups', async () => {
      const res = await asHrA('/api/rule-fields')
      expect(res.status).toBe(200)

      const fields = await bodyOf<RuleFieldList>(res)
      expect(fields).toHaveLength(14)
      expect(fields[0]?.field).toBe('employment_type')

      const departmentId = fields.find((field) => field.field === 'department_id')
      expect(departmentId).toMatchObject({ lookup: 'departments', valueType: 'id' })
      expect(fields.find((field) => field.field === 'work_location_id')?.lookup).toBe(
        'work-locations',
      )
      expect(fields.find((field) => field.field === 'group')?.lookup).toBe('groups')
      expect(fields.find((field) => field.field === 'manager_id')?.lookup).toBe('employees')

      expect(fields.find((field) => field.field === 'employment_type')?.values).toEqual([
        'full_time',
        'part_time',
        'contractor',
        'intern',
      ])
      expect(fields.find((field) => field.field === 'tenure_months')?.operators).toEqual([
        'gte',
        'lt',
      ])
    })

    it('refuses the employee role', async () => {
      const res = await asEmployeeA('/api/rule-fields')
      expect(res.status).toBe(403)
      expect((await problemOf(res)).code).toBe('forbidden')
    })
  })
})
