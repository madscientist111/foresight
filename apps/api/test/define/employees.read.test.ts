import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  EmployeeDetail,
  EmployeeListItem,
  EmployeePage,
  EmployeeVersion,
  EmployeeVersionList,
  ProblemDetails,
} from '@foresight/contracts'
import { EmployeeListItemSchema } from '@foresight/contracts'
import {
  insertEmployeeVersion,
  supersedeEmployeeVersions,
} from '../../src/db/queries/employee_versions.queries.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import { createFixtures, type Builders, type CompanyRef } from '../fixtures/index.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn } from '../helpers/auth.js'

type FxEmployee = Awaited<ReturnType<Builders['employee']>>
type FxUser = Awaited<ReturnType<Builders['user']>>
const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const pageOf = async (res: Response): Promise<EmployeePage> => (await res.json()) as EmployeePage

const detailOf = async (res: Response): Promise<EmployeeDetail> =>
  (await res.json()) as EmployeeDetail

const versionsOf = async (res: Response): Promise<EmployeeVersionList> =>
  (await res.json()) as EmployeeVersionList

const itemNamed = (page: EmployeePage, fullName: string): EmployeeListItem => {
  const item = page.items.find((candidate) => candidate.fullName === fullName)
  if (item === undefined) throw new Error(`${fullName} is not on the page`)
  return item
}

const versionsIn = (list: EmployeeVersionList): EmployeeVersion[] => list.items

// The fixtures record every row at T1; a correction made in the test records at T2.
const T1 = '2026-12-06T12:00:00Z'
const T2 = new Date('2026-12-06T13:00:00Z')

describe('employee reads', () => {
  let t: TestApp
  let fx: Builders

  let coA: CompanyRef
  let coB: CompanyRef
  let engineering: string
  let sales: string

  let priya: FxEmployee
  let nina: FxEmployee
  let tom: FxEmployee
  let dana: FxEmployee
  let ana: FxEmployee
  let bob: FxEmployee

  let hrA: FxUser
  let employeeA: FxUser
  let hrB: FxUser

  let hrACookie: string
  let employeeACookie: string
  let hrBCookie: string

  beforeAll(async () => {
    t = await createTestApp()
    fx = createFixtures(t.db, { auth: t.auth })

    coA = await fx.company({ name: 'Alpha', slug: 'alpha' })
    coB = await fx.company({ name: 'Beta', slug: 'beta' })

    engineering = await fx.department(coA, 'Engineering')
    sales = await fx.department(coA, 'Sales')

    ana = await fx.employee(coA, {
      fullName: 'Ana Alvi',
      email: 'ana@a.test',
      versions: [{ validFrom: '2020-02-03', hireDate: '2020-02-03' }],
    })
    priya = await fx.employee(coA, {
      fullName: 'Priya Patel',
      email: 'priya@a.test',
      versions: [
        { validFrom: '2023-03-01', departmentId: sales },
        { validFrom: '2024-06-01', departmentId: engineering },
      ],
    })
    nina = await fx.employee(coA, {
      fullName: 'Nina Novak',
      email: 'nina@a.test',
      versions: [{ validFrom: '2027-01-05' }],
    })
    tom = await fx.employee(coA, {
      fullName: 'Tom Torres',
      email: 'tom@a.test',
      versions: [{ validFrom: '2022-04-01', validTo: '2026-10-01' }],
    })
    dana = await fx.employee(coA, {
      fullName: 'Dana Diaz',
      email: 'dana@a.test',
      versions: [
        {
          validFrom: '2021-05-10',
          hireDate: '2021-05-10',
          departmentId: engineering,
          managerId: ana.id,
        },
      ],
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

    hrACookie = await signIn(t.app, hrA.email, hrA.password)
    employeeACookie = await signIn(t.app, employeeA.email, employeeA.password)
    hrBCookie = await signIn(t.app, hrB.email, hrB.password)
  })

  afterAll(async () => {
    await t.close()
  })

  const list = (query = ''): Promise<Response> => asUser(t.app, hrACookie)(`/api/employees${query}`)

  describe('GET /api/employees', () => {
    it('finds an employee by name and by email, case-insensitively', async () => {
      const byName = await list('?query=PRIYA')
      expect(byName.status).toBe(200)
      expect((await pageOf(byName)).items.map((item) => item.fullName)).toEqual(['Priya Patel'])

      const byEmail = await list('?query=priya@a')
      expect((await pageOf(byEmail)).items.map((item) => item.email)).toEqual(['priya@a.test'])
    })

    it('reports the version in force today and the employment status of each row', async () => {
      const page = await pageOf(await list())

      const priyaItem = itemNamed(page, 'Priya Patel')
      expect(priyaItem.status).toBe('employed')
      expect(priyaItem.version?.departmentId).toBe(engineering)
      expect(priyaItem.version?.validFrom).toBe('2024-06-01')
      expect(priyaItem.version?.recordedAt).toBe(new Date(T1).toISOString())
      // The strict contract, not just the fields this test reads: the response carries no extras.
      expect(EmployeeListItemSchema.parse(priyaItem)).toEqual(priyaItem)

      const ninaItem = itemNamed(page, 'Nina Novak')
      expect(ninaItem.status).toBe('not_started')
      expect(ninaItem.version).toBeNull()

      const tomItem = itemNamed(page, 'Tom Torres')
      expect(tomItem.status).toBe('ended')
      expect(tomItem.version).toBeNull()

      const anaItem = itemNamed(page, 'Ana Alvi')
      expect(anaItem.status).toBe('employed')
      expect(anaItem.version?.hireDate).toBe('2020-02-03')
    })

    it('reads a past date with asOf', async () => {
      const page = await pageOf(await list('?asOf=2024-01-01'))
      const priyaItem = itemNamed(page, 'Priya Patel')

      expect(priyaItem.status).toBe('employed')
      expect(priyaItem.version?.departmentId).toBe(sales)
      expect(priyaItem.version?.validFrom).toBe('2023-03-01')
    })

    it('filters on the version in force on asOf', async () => {
      const page = await pageOf(await list(`?departmentId=${engineering}`))

      expect(page.items.map((item) => item.fullName).toSorted()).toEqual([
        'Dana Diaz',
        'Priya Patel',
      ])
    })

    it('filters by manager', async () => {
      const page = await pageOf(await list(`?managerId=${ana.id}`))

      expect(page.items.map((item) => item.fullName)).toEqual(['Dana Diaz'])
    })

    it('sorts by name and drops the order on request', async () => {
      const ascending = await pageOf(await list())
      const descending = await pageOf(await list('?sortBy=fullName&sortOrder=desc'))

      expect(ascending.items.map((item) => item.fullName)).toEqual(
        descending.items.map((item) => item.fullName).toReversed(),
      )
      expect(ascending.items.map((item) => item.fullName).toSorted()).toEqual(
        ascending.items.map((item) => item.fullName),
      )
    })

    it('sorts by the earliest hire date of the current versions', async () => {
      const page = await pageOf(await list('?sortBy=hireDate'))

      expect(page.items.map((item) => item.fullName)).toEqual([
        'Ana Alvi',
        'Dana Diaz',
        'Tom Torres',
        'Priya Patel',
        'Nina Novak',
      ])
    })

    it('walks every employee of the company exactly once with limit and cursor', async () => {
      const seen: string[] = []
      let cursor: string | null = null
      let pages = 0

      do {
        const path: string =
          cursor === null
            ? '/api/employees?limit=2'
            : `/api/employees?limit=2&cursor=${encodeURIComponent(cursor)}`
        const res = await asUser(t.app, hrACookie)(path)
        expect(res.status).toBe(200)

        const page = await pageOf(res)
        seen.push(...page.items.map((item) => item.id))
        cursor = page.nextCursor
        pages += 1
      } while (cursor !== null && pages < 10)

      expect(seen.toSorted()).toEqual([priya.id, nina.id, tom.id, dana.id, ana.id].toSorted())
      expect(new Set(seen).size).toBe(seen.length)
    })

    it('never shows another company rows', async () => {
      const page = await pageOf(await list())

      expect(page.items.map((item) => item.id)).not.toContain(bob.id)

      const otherCompany = await pageOf(await asUser(t.app, hrBCookie)('/api/employees'))
      expect(otherCompany.items.map((item) => item.fullName)).toEqual(['Bob Beta'])
    })

    it('refuses limit=0 and an unknown query parameter with 422', async () => {
      const emptyLimit = await list('?limit=0')
      expect(emptyLimit.status).toBe(422)
      expect((await problemOf(emptyLimit)).errors?.map((error) => error.path)).toContain(
        'query.limit',
      )

      const unknown = await list('?foo=1')
      expect(unknown.status).toBe(422)
      expect((await problemOf(unknown)).code).toBe('validation_error')
    })

    it('refuses a hand-made cursor with 422', async () => {
      const res = await list(`?cursor=${encodeURIComponent('not-a-cursor')}`)

      expect(res.status).toBe(422)
      expect((await problemOf(res)).errors?.map((error) => error.path)).toContain('query.cursor')
    })

    it('answers 403 for the employee role and 401 without a session', async () => {
      const asEmployee = await asUser(t.app, employeeACookie)('/api/employees')
      expect(asEmployee.status).toBe(403)
      expect((await problemOf(asEmployee)).code).toBe('forbidden')

      const anonymous = await t.app.request('/api/employees')
      expect(anonymous.status).toBe(401)
      expect((await problemOf(anonymous)).code).toBe('unauthenticated')
    })
  })

  describe('GET /api/employees/{id}', () => {
    it('reads the version in force today and on a past date', async () => {
      const today = await detailOf(await asUser(t.app, hrACookie)(`/api/employees/${priya.id}`))
      expect(today.asOf).toBe('2026-12-06')
      expect(today.knownAt).toBeNull()
      expect(today.status).toBe('employed')
      expect(today.version?.departmentId).toBe(engineering)
      expect(today.version?.validFrom).toBe('2024-06-01')

      const past = await detailOf(
        await asUser(t.app, hrACookie)(`/api/employees/${priya.id}?asOf=2023-06-01`),
      )
      expect(past.asOf).toBe('2023-06-01')
      expect(past.version?.departmentId).toBe(sales)
      expect(past.version?.validFrom).toBe('2023-03-01')
    })

    it('reports an employee who has not started yet', async () => {
      const ninaDetail = await detailOf(await asUser(t.app, hrACookie)(`/api/employees/${nina.id}`))

      expect(ninaDetail.status).toBe('not_started')
      expect(ninaDetail.version).toBeNull()
    })

    it('answers 404 for another company and for an unknown id, 422 for a malformed one', async () => {
      const cross = await asUser(t.app, hrACookie)(`/api/employees/${bob.id}`)
      expect(cross.status).toBe(404)
      expect((await problemOf(cross)).code).toBe('not_found')

      const unknown = await asUser(t.app, hrACookie)(`/api/employees/${uuidv7()}`)
      expect(unknown.status).toBe(404)

      const malformed = await asUser(t.app, hrACookie)('/api/employees/abc')
      expect(malformed.status).toBe(422)
      expect((await problemOf(malformed)).code).toBe('validation_error')
    })
  })

  describe('GET /api/employees/{id}?knownAt=', () => {
    beforeAll(async () => {
      // A correction: Priya's open Engineering version (recorded T1) is replaced by a head that
      // ends 2026-07-01 and a new row from 2026-07-01 in TX, both recorded at T2.
      const openVersionId = priya.versionIds[1]
      if (openVersionId === undefined) throw new Error('fixture has no open version')

      await supersedeEmployeeVersions(t.db, coA.companyId, [openVersionId], T2)

      const attributes = {
        employeeId: priya.id,
        employmentType: 'full_time' as const,
        payType: 'salaried' as const,
        country: 'US',
        state: 'CA',
        departmentId: engineering,
        workLocationId: null,
        positionType: 'ic' as const,
        positionLevel: 50,
        workMode: 'office' as const,
        managerId: null,
        hireDate: '2023-03-01',
        recordedAt: T2,
      }

      await insertEmployeeVersion(t.db, coA.companyId, {
        ...attributes,
        id: uuidv7(),
        validFrom: '2024-06-01',
        validTo: '2026-07-01',
        supersededAt: T2,
      })
      await insertEmployeeVersion(t.db, coA.companyId, {
        ...attributes,
        id: uuidv7(),
        validFrom: '2026-07-01',
        validTo: null,
        state: 'TX',
        supersededAt: null,
      })
    })

    it('reads what the system believes now after a correction', async () => {
      const detail = await detailOf(
        await asUser(t.app, hrACookie)(`/api/employees/${priya.id}?asOf=2026-08-01`),
      )

      expect(detail.status).toBe('employed')
      expect(detail.version?.state).toBe('TX')
      expect(detail.version?.validFrom).toBe('2026-07-01')
    })

    it('reads what the system believed before the correction', async () => {
      const res = await asUser(
        t.app,
        hrACookie,
      )(`/api/employees/${priya.id}?asOf=2026-08-01&knownAt=2026-12-06T12%3A30%3A00Z`)
      expect(res.status).toBe(200)

      const detail = await detailOf(res)
      expect(detail.knownAt).toBe('2026-12-06T12:30:00.000Z')
      expect(detail.status).toBe('employed')
      expect(detail.version?.state).toBe('CA')
      expect(detail.version?.validFrom).toBe('2024-06-01')
      expect(detail.version?.validTo).toBeNull()
    })

    it('knows nothing recorded before the fixtures were written', async () => {
      const res = await asUser(
        t.app,
        hrACookie,
      )(`/api/employees/${priya.id}?knownAt=2026-01-01T00:00:00Z`)
      expect(res.status).toBe(200)

      const detail = await detailOf(res)
      expect(detail.knownAt).toBe('2026-01-01T00:00:00.000Z')
      expect(detail.version).toBeNull()
      expect(detail.status).toBe('ended')
    })

    it('refuses a knownAt that is not an instant', async () => {
      const res = await asUser(t.app, hrACookie)(`/api/employees/${priya.id}?knownAt=garbage`)

      expect(res.status).toBe(422)
      expect((await problemOf(res)).errors?.map((error) => error.path)).toContain('query.knownAt')
    })
  })

  // The correction the knownAt suite makes is part of the story: these count Priya's rows after it.
  describe('GET /api/employees/{id}/versions', () => {
    it('lists the current versions of an employee only', async () => {
      const res = await asUser(t.app, hrACookie)(`/api/employees/${priya.id}/versions`)
      expect(res.status).toBe(200)

      const items = versionsIn(await versionsOf(res))
      expect(items.map((item) => item.validFrom)).toEqual(['2023-03-01', '2026-07-01'])
      expect(items.every((item) => item.supersededAt === null)).toBe(true)
      expect(items.every((item) => item.employeeId === priya.id)).toBe(true)
    })

    it('includes superseded rows on request, with their supersededAt', async () => {
      const res = await asUser(
        t.app,
        hrACookie,
      )(`/api/employees/${priya.id}/versions?includeSuperseded=true`)
      expect(res.status).toBe(200)

      const items = versionsIn(await versionsOf(res))
      expect(items.map((item) => item.validFrom)).toEqual([
        '2023-03-01',
        '2024-06-01',
        '2024-06-01',
        '2026-07-01',
      ])

      const superseded = items.filter((item) => item.supersededAt !== null)
      expect(superseded).toHaveLength(2)
      expect(superseded.map((item) => item.supersededAt)).toEqual([
        new Date(T2).toISOString(),
        new Date(T2).toISOString(),
      ])
      // Same validFrom: the row recorded first comes first, the correction after it.
      expect(items[1]?.validTo).toBeNull()
      expect(items[2]?.validTo).toBe('2026-07-01')
    })

    it('answers 404 for another company and 403 for the employee role', async () => {
      const cross = await asUser(t.app, hrACookie)(`/api/employees/${bob.id}/versions`)
      expect(cross.status).toBe(404)

      const asEmployee = await asUser(t.app, employeeACookie)(`/api/employees/${priya.id}/versions`)
      expect(asEmployee.status).toBe(403)
    })
  })
})
