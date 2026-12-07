import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { count } from 'drizzle-orm'
import type { ProblemDetails } from '@foresight/contracts'
import { getEmployeeByEmail } from '../src/db/queries/employees.queries.js'
import { member, user } from '../src/db/schema/index.js'
import {
  GLOBEX_COMPANY_ID,
  GLOBEX_TIMEZONE,
  SEED_COMPANY_ID,
  SEED_PASSWORD,
  SEED_TIMEZONE,
  SEED_USERS,
  type SeedUser,
} from '../src/db/seed-data.js'
import { seed } from '../src/db/seed.js'
import { createSilentLogger } from '../src/lib/logger.js'
import { createTestApp, type TestApp } from './helpers/app.js'
import { asUser, signIn } from './helpers/auth.js'

type MeBody = {
  user: { id: string; email: string; name: string }
  company: { id: string; name: string; timezone: string }
  role: 'owner' | 'hr_admin' | 'employee'
  employeeId: string | null
}

const ACME = { id: SEED_COMPANY_ID, name: 'Acme Inc', timezone: SEED_TIMEZONE }
const GLOBEX = { id: GLOBEX_COMPANY_ID, name: 'Globex', timezone: GLOBEX_TIMEZONE }

describe('case 8: the seed creates users who can sign in', () => {
  let t: TestApp

  const seedDemo = (): ReturnType<typeof seed> =>
    seed({ db: t.db, clock: t.clock, logger: createSilentLogger(), auth: t.auth })

  const meOf = async (email: string): Promise<MeBody> => {
    const cookie = await signIn(t.app, email, SEED_PASSWORD)
    const res = await asUser(t.app, cookie)('/api/me')
    expect(res.status).toBe(200)
    return (await res.json()) as MeBody
  }

  const employeeByEmail = async (companyId: string, email: string) => {
    const employee = await getEmployeeByEmail(t.db, companyId, email)
    if (!employee) throw new Error(`seed test: ${email} not found in company ${companyId}`)
    return employee
  }

  const countUsers = async (): Promise<number> => {
    const rows = await t.db.select({ value: count() }).from(user)
    return rows[0]?.value ?? 0
  }

  const countMembers = async (): Promise<number> => {
    const rows = await t.db.select({ value: count() }).from(member)
    return rows[0]?.value ?? 0
  }

  beforeAll(async () => {
    t = await createTestApp()
    await seedDemo()
  })

  afterAll(async () => {
    await t.close()
  })

  it('signs in hr@acme.test as hr_admin of Acme Inc with no employee record', async () => {
    const me = await meOf('hr@acme.test')
    expect(me.company).toEqual(ACME)
    expect(me.role).toBe('hr_admin')
    expect(me.employeeId).toBeNull()
  })

  it('signs in owner@acme.test as owner, linked to Grace Chen', async () => {
    const me = await meOf('owner@acme.test')
    expect(me.company).toEqual(ACME)
    expect(me.role).toBe('owner')

    const grace = await employeeByEmail(SEED_COMPANY_ID, 'grace@acme.test')
    expect(me.employeeId).toBe(grace.id)
  })

  it('signs in priya@acme.test as employee, linked to Priya Sharma', async () => {
    const me = await meOf('priya@acme.test')
    expect(me.company).toEqual(ACME)
    expect(me.role).toBe('employee')

    const priya = await employeeByEmail(SEED_COMPANY_ID, 'priya@acme.test')
    expect(me.employeeId).toBe(priya.id)
  })

  it('signs in sam@acme.test as employee, linked to Sam Lee', async () => {
    const me = await meOf('sam@acme.test')
    expect(me.company).toEqual(ACME)
    expect(me.role).toBe('employee')

    const sam = await employeeByEmail(SEED_COMPANY_ID, 'sam@acme.test')
    expect(me.employeeId).toBe(sam.id)
  })

  it('signs in hr@globex.test as Globex HR in London', async () => {
    const me = await meOf('hr@globex.test')
    expect(me.company).toEqual(GLOBEX)
    expect(me.role).toBe('hr_admin')
    expect(me.employeeId).toBeNull()
  })

  it('keeps Acme HR out of a Globex employee record', async () => {
    const alice = await employeeByEmail(GLOBEX_COMPANY_ID, 'alice@globex.test')
    const cookie = await signIn(t.app, 'hr@acme.test', SEED_PASSWORD)

    const res = await asUser(t.app, cookie)(`/api/employees/${alice.id}`)
    expect(res.status).toBe(404)
    expect(((await res.json()) as ProblemDetails).code).toBe('not_found')
  })

  it('seeds every documented user', () => {
    const emails = new Set(SEED_USERS.map((spec: SeedUser) => spec.email))
    expect([...emails].toSorted()).toEqual([
      'hr@acme.test',
      'hr@globex.test',
      'multi@acme.test',
      'owner@acme.test',
      'priya@acme.test',
      'sam@acme.test',
    ])
  })

  it('is idempotent: a second run adds no user or member rows', async () => {
    const usersBefore = await countUsers()
    const membersBefore = await countMembers()
    expect(usersBefore).toBeGreaterThan(0)
    expect(membersBefore).toBeGreaterThan(0)

    const second = await seedDemo()

    expect(second.created).toBe(false)
    expect(await countUsers()).toBe(usersBefore)
    expect(await countMembers()).toBe(membersBefore)
  })
})
