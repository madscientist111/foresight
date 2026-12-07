import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProblemDetails } from '@foresight/contracts'
import { createAuthUser } from '../src/auth/users.js'
import { insertEmployee } from '../src/db/queries/employees.queries.js'
import { updateMemberRole } from '../src/db/queries/member.queries.js'
import { uuidv7 } from '../src/lib/uuid.js'
import { createTestApp, type TestApp } from './helpers/app.js'
import { asUser, signIn, TEST_ORIGIN } from './helpers/auth.js'
import { pgErrorOf } from './helpers/pg-error.js'
import { createFixtures, type Builders, type CompanyRef } from './fixtures/index.js'

type MeBody = {
  user: { id: string; email: string; name: string }
  company: { id: string; name: string; timezone: string }
  role: 'owner' | 'hr_admin' | 'employee'
  employeeId: string | null
}

type EmployeeBody = { id: string; fullName: string; email: string }

type FxUser = Awaited<ReturnType<Builders['user']>>
type FxEmployee = Awaited<ReturnType<Builders['employee']>>

type OpenApiOperation = { responses?: Record<string, unknown> }
type OpenApiDoc = { paths?: Record<string, { get?: OpenApiOperation }> }

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const jsonBody = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** The raw sign-in call, for the cases that assert on the failure instead of the cookie. */
const signInRequest = async (
  testApp: TestApp,
  email: string,
  password: string,
): Promise<Response> =>
  testApp.app.request('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
    body: JSON.stringify({ email, password }),
  })

/** Applies every Set-Cookie on the response to the cookie header, replacing values by name. */
const mergeCookies = (cookie: string, headers: Headers): string => {
  const pairs = new Map<string, string>()

  for (const pair of cookie.split(';')) {
    const trimmed = pair.trim()
    const name = trimmed.split('=')[0]
    if (name !== undefined && name !== '') pairs.set(name, trimmed)
  }

  for (const setCookie of headers.getSetCookie()) {
    const pair = setCookie.split(';')[0] ?? ''
    const name = pair.split('=')[0]
    if (name !== undefined && name !== '') pairs.set(name, pair)
  }

  return [...pairs.values()].join('; ')
}

/** The reason a rejected write carries, also written so the driver error can be inspected. */
const rejectionOf = (write: Promise<unknown>): Promise<unknown> =>
  write.catch((reason: unknown) => reason)

describe('auth and tenancy', () => {
  let t: TestApp

  let coA: CompanyRef
  let coB: CompanyRef
  let empA: FxEmployee
  let empA2: FxEmployee
  let empB: FxEmployee

  let hrA: FxUser
  let ownerA: FxUser
  let employeeA: FxUser
  let hrB: FxUser
  let multi: FxUser
  let demoted: FxUser
  let loner: { id: string; email: string }

  const LONER_PASSWORD = 'pw-loner-123456'

  beforeAll(async () => {
    t = await createTestApp()
    const fx = createFixtures(t.db, { auth: t.auth })

    coA = await fx.company({ name: 'Alpha', slug: 'alpha' })
    coB = await fx.company({ name: 'Beta', slug: 'beta', timezone: 'Europe/London' })

    empA = await fx.employee(coA, {
      fullName: 'Ann Alpha',
      email: 'ann@alpha.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    empA2 = await fx.employee(coA, {
      fullName: 'Eve Alpha',
      email: 'eve@alpha.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    empB = await fx.employee(coB, {
      fullName: 'Bob Beta',
      email: 'bob@beta.test',
      versions: [{ validFrom: '2024-01-01' }],
    })

    hrA = await fx.user(coA, {
      email: 'hr-a@alpha.test',
      name: 'Hana Alpha',
      role: 'hr_admin',
      password: 'pw-hrA-123456',
    })
    ownerA = await fx.user(coA, {
      email: 'owner-a@alpha.test',
      name: 'Olga Alpha',
      role: 'owner',
      password: 'pw-ownerA-123456',
    })
    employeeA = await fx.user(coA, {
      email: 'eve@alpha.test',
      name: 'Eve Alpha',
      role: 'employee',
      password: 'pw-employeeA-123456',
      employeeId: empA2.id,
    })
    hrB = await fx.user(coB, {
      email: 'hr-b@beta.test',
      name: 'Hugo Beta',
      role: 'hr_admin',
      password: 'pw-hrB-123456',
    })

    // Two memberships for one user: A first, so A is the oldest.
    multi = await fx.user(coA, {
      email: 'multi@x.test',
      name: 'Morgan Multi',
      role: 'hr_admin',
      password: 'pw-multi-123456',
    })
    multi = await fx.user(coB, { email: 'multi@x.test', role: 'hr_admin' })

    demoted = await fx.user(coA, {
      email: 'demoted@alpha.test',
      name: 'Dana Demoted',
      role: 'hr_admin',
      password: 'pw-demoted-123456',
    })

    // Made through the admin path, since public sign-up is disabled and this user has no company.
    loner = await createAuthUser(t.auth, {
      email: 'loner@x.test',
      name: 'Lone Wolf',
      password: LONER_PASSWORD,
    })
  })

  afterAll(async () => {
    await t.close()
  })

  describe('sign-in', () => {
    it('returns a session cookie and /api/me echoes the caller, company and role', async () => {
      const cookie = await signIn(t.app, hrA.email, hrA.password)

      const res = await asUser(t.app, cookie)('/api/me')
      expect(res.status).toBe(200)
      expect((await res.json()) as MeBody).toEqual({
        user: { id: hrA.id, email: hrA.email, name: 'Hana Alpha' },
        company: { id: coA.companyId, name: 'Alpha', timezone: 'America/Los_Angeles' },
        role: 'hr_admin',
        employeeId: null,
      })
    })

    it('reports the linked employee record of an employee user', async () => {
      const cookie = await signIn(t.app, employeeA.email, employeeA.password)

      const res = await asUser(t.app, cookie)('/api/me')
      expect(res.status).toBe(200)
      const body = (await res.json()) as MeBody
      expect(body.role).toBe('employee')
      expect(body.employeeId).toBe(empA2.id)
      expect(body.user).toEqual({ id: employeeA.id, email: employeeA.email, name: 'Eve Alpha' })
    })

    it('rejects a wrong password with 401', async () => {
      const res = await signInRequest(t, hrA.email, 'not-the-password')
      expect(res.status).toBe(401)
    })

    it('answers /api/me without a cookie with a 401 Problem Details', async () => {
      const res = await t.app.request('/api/me')

      expect(res.status).toBe(401)
      expect(res.headers.get('content-type') ?? '').toContain('application/problem+json')
      const body = await problemOf(res)
      expect(body.code).toBe('unauthenticated')
      expect(body.requestId).toBe(res.headers.get('x-request-id'))
    })
  })

  describe('A6: a user of company A cannot read an employee of company B', () => {
    it('hides company B employees behind a 404', async () => {
      const cookie = await signIn(t.app, hrA.email, hrA.password)

      const cross = await asUser(t.app, cookie)(`/api/employees/${empB.id}`)
      expect(cross.status).toBe(404)
      expect((await problemOf(cross)).code).toBe('not_found')
    })

    it('shows the same employee to an HR admin of company B', async () => {
      const cookie = await signIn(t.app, hrB.email, hrB.password)

      const res = await asUser(t.app, cookie)(`/api/employees/${empB.id}`)
      expect(res.status).toBe(200)
      expect((await res.json()) as EmployeeBody).toMatchObject({
        id: empB.id,
        fullName: 'Bob Beta',
        email: 'bob@beta.test',
      })
    })

    it('reads an employee of the caller own company', async () => {
      const cookie = await signIn(t.app, hrA.email, hrA.password)

      const res = await asUser(t.app, cookie)(`/api/employees/${empA.id}`)
      expect(res.status).toBe(200)
      expect((await res.json()) as EmployeeBody).toMatchObject({
        id: empA.id,
        fullName: 'Ann Alpha',
        email: 'ann@alpha.test',
      })
    })

    it('answers 404 for an unknown id and 422 for a non-uuid id', async () => {
      const cookie = await signIn(t.app, hrA.email, hrA.password)

      const unknown = await asUser(t.app, cookie)(`/api/employees/${uuidv7()}`)
      expect(unknown.status).toBe(404)
      expect((await problemOf(unknown)).code).toBe('not_found')

      const malformed = await asUser(t.app, cookie)('/api/employees/abc')
      expect(malformed.status).toBe(422)
      expect((await problemOf(malformed)).code).toBe('validation_error')
    })
  })

  describe('A7 role: an employee cannot call an HR route', () => {
    it('forbids the employee role on GET /api/employees/{id}', async () => {
      const cookie = await signIn(t.app, employeeA.email, employeeA.password)

      const res = await asUser(t.app, cookie)(`/api/employees/${empA.id}`)
      expect(res.status).toBe(403)
      expect((await problemOf(res)).code).toBe('forbidden')
    })

    it('allows hr_admin and owner on the same route', async () => {
      const hrCookie = await signIn(t.app, hrA.email, hrA.password)
      const ownerCookie = await signIn(t.app, ownerA.email, ownerA.password)

      expect((await asUser(t.app, hrCookie)(`/api/employees/${empA.id}`)).status).toBe(200)
      expect((await asUser(t.app, ownerCookie)(`/api/employees/${empA.id}`)).status).toBe(200)
    })

    it('still lets the employee use /api/me', async () => {
      const cookie = await signIn(t.app, employeeA.email, employeeA.password)

      const res = await asUser(t.app, cookie)('/api/me')
      expect(res.status).toBe(200)
      expect(((await res.json()) as MeBody).role).toBe('employee')
    })
  })

  describe('active company: the session follows set-active', () => {
    it('starts on the oldest membership and switches to the chosen company', async () => {
      const cookie = await signIn(t.app, multi.email, multi.password)

      const first = await asUser(t.app, cookie)('/api/me')
      expect(first.status).toBe(200)
      expect(((await first.json()) as MeBody).company).toEqual({
        id: coA.companyId,
        name: 'Alpha',
        timezone: 'America/Los_Angeles',
      })
      expect((await asUser(t.app, cookie)(`/api/employees/${empA.id}`)).status).toBe(200)

      const switchRes = await asUser(t.app, cookie)(
        '/api/auth/organization/set-active',
        jsonBody({ organizationId: coB.companyId }),
      )
      expect(switchRes.status).toBe(200)
      const switched = mergeCookies(cookie, switchRes.headers)

      expect((await asUser(t.app, switched)(`/api/employees/${empA.id}`)).status).toBe(404)
      expect((await asUser(t.app, switched)(`/api/employees/${empB.id}`)).status).toBe(200)

      const meRes = await asUser(t.app, switched)('/api/me')
      expect(meRes.status).toBe(200)
      expect(((await meRes.json()) as MeBody).company).toEqual({
        id: coB.companyId,
        name: 'Beta',
        timezone: 'Europe/London',
      })
    })

    it('keeps the same company when set-active repeats it', async () => {
      const cookie = await signIn(t.app, multi.email, multi.password)

      const firstSwitch = await asUser(t.app, cookie)(
        '/api/auth/organization/set-active',
        jsonBody({ organizationId: coB.companyId }),
      )
      expect(firstSwitch.status).toBe(200)
      const switched = mergeCookies(cookie, firstSwitch.headers)

      const again = await asUser(t.app, switched)(
        '/api/auth/organization/set-active',
        jsonBody({ organizationId: coB.companyId }),
      )
      expect(again.status).toBe(200)
      const againCookie = mergeCookies(switched, again.headers)

      expect((await asUser(t.app, againCookie)(`/api/employees/${empA.id}`)).status).toBe(404)
      expect((await asUser(t.app, againCookie)(`/api/employees/${empB.id}`)).status).toBe(200)
      const meRes = await asUser(t.app, againCookie)('/api/me')
      expect(((await meRes.json()) as MeBody).company.id).toBe(coB.companyId)
    })
  })

  describe('no membership: a user without a company is stopped at the session stage', () => {
    it('signs in but /api/me answers 403 no_active_company', async () => {
      const cookie = await signIn(t.app, loner.email, LONER_PASSWORD)

      const res = await asUser(t.app, cookie)('/api/me')
      expect(res.status).toBe(403)
      expect((await problemOf(res)).code).toBe('no_active_company')
    })
  })

  describe('role read live: a demoted member loses access on the next request', () => {
    it('answers 200 before the demotion and 403 after it', async () => {
      const cookie = await signIn(t.app, demoted.email, demoted.password)
      expect((await asUser(t.app, cookie)(`/api/employees/${empA.id}`)).status).toBe(200)

      await updateMemberRole(t.db, coA.companyId, demoted.id, 'employee', new Date())

      const res = await asUser(t.app, cookie)(`/api/employees/${empA.id}`)
      expect(res.status).toBe(403)
      expect((await problemOf(res)).code).toBe('forbidden')
    })
  })

  describe('tenancy spoofing: the client cannot pick the company', () => {
    it('ignores an X-Company-Id header', async () => {
      const cookie = await signIn(t.app, hrA.email, hrA.password)
      const spoofed = { headers: { 'X-Company-Id': coB.companyId } }

      const cross = await asUser(t.app, cookie)(`/api/employees/${empB.id}`, spoofed)
      expect(cross.status).toBe(404)

      const own = await asUser(t.app, cookie)(`/api/employees/${empA.id}`, spoofed)
      expect(own.status).toBe(200)
    })

    it('refuses an unknown companyId query parameter with 422', async () => {
      const cookie = await signIn(t.app, hrA.email, hrA.password)

      const employees = await asUser(
        t.app,
        cookie,
      )(`/api/employees/${empB.id}?companyId=${coB.companyId}`)
      expect(employees.status).toBe(422)
      expect((await problemOf(employees)).code).toBe('validation_error')

      const me = await asUser(t.app, cookie)('/api/me?companyId=x')
      expect(me.status).toBe(422)
      expect((await problemOf(me)).code).toBe('validation_error')
    })
  })

  describe('foreign keys: employees need a real company and a real user', () => {
    it('rejects a row whose company does not exist', async () => {
      const write = insertEmployee(t.db, uuidv7(), {
        id: uuidv7(),
        fullName: 'Ghost Employee',
        email: 'ghost@x.test',
        userId: null,
      })

      await expect(write).rejects.toThrow(/Failed query/)
      expect(pgErrorOf(await rejectionOf(write))?.code).toBe('23503')
    })

    it('rejects a row whose user does not exist', async () => {
      const write = insertEmployee(t.db, coA.companyId, {
        id: uuidv7(),
        fullName: 'Nobody Employee',
        email: 'nobody@x.test',
        userId: 'nobody',
      })

      await expect(write).rejects.toThrow(/Failed query/)
      expect(pgErrorOf(await rejectionOf(write))?.code).toBe('23503')
    })
  })

  describe('openapi: the new routes document their failure responses', () => {
    it('lists /api/me and /api/employees/{id} with 401 and 403', async () => {
      const res = await t.app.request('/api/openapi.json')
      expect(res.status).toBe(200)
      const doc = (await res.json()) as OpenApiDoc

      const me = doc.paths?.['/api/me']?.get
      expect(me, 'GET /api/me must be documented').toBeDefined()
      expect(me?.responses?.['401']).toBeDefined()
      expect(me?.responses?.['403']).toBeDefined()

      const employees = doc.paths?.['/api/employees/{id}']?.get
      expect(employees, 'GET /api/employees/{id} must be documented').toBeDefined()
      expect(employees?.responses?.['401']).toBeDefined()
      expect(employees?.responses?.['403']).toBeDefined()
      expect(employees?.responses?.['404']).toBeDefined()
    })
  })
})
