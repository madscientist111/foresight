import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  CreateEmployeeResponse,
  EmployeeDetail,
  EmployeePreviewResponse,
  EmployeeVersionList,
  OffboardPreviewResponse,
  OffboardResponse,
  ProblemDetails,
  VersionPreviewResponse,
  VersionWriteResponse,
} from '@foresight/contracts'
import {
  CreateEmployeeResponseSchema,
  EmployeePreviewResponseSchema,
  OffboardPreviewResponseSchema,
  OffboardResponseSchema,
  VersionPreviewResponseSchema,
  VersionWriteResponseSchema,
} from '@foresight/contracts'
import { getCategoryByKey } from '../../src/db/queries/categories.queries.js'
import { listLiveDepartments } from '../../src/db/queries/departments.queries.js'
import { getEmployeeByEmail, listEmployees } from '../../src/db/queries/employees.queries.js'
import { listEventsForEntity } from '../../src/db/queries/events.queries.js'
import { listLivePoliciesForCategory } from '../../src/db/queries/policies.queries.js'
import { listQueuedJobs } from '../../src/db/queries/recompute_jobs.queries.js'
import { insertRuleVersion } from '../../src/db/queries/rule_versions.queries.js'
import { insertRule } from '../../src/db/queries/rules.queries.js'
import type { Employee, RecomputeJob } from '../../src/db/schema/index.js'
import { GLOBEX_COMPANY_ID, SEED_COMPANY_ID, SEED_PASSWORD } from '../../src/db/seed-data.js'
import { seed } from '../../src/db/seed.js'
import { createPinnedClock } from '../../src/lib/clock.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn } from '../helpers/auth.js'

type Caller = ReturnType<typeof asUser>
type Decision = EmployeePreviewResponse['categories'][number]

const bodyOf = async <T>(res: Response): Promise<T> => (await res.json()) as T

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const decisionOf = (decisions: readonly Decision[], categoryId: string): Decision => {
  const decision = decisions.find((candidate) => candidate.categoryId === categoryId)
  if (decision === undefined) throw new Error(`no decision for category ${categoryId}`)
  return decision
}

const STALE = '0'.repeat(64)

// The demo clock is pinned to 2026-12-06; `now` moves a minute per tick, so a row recorded before
// another one stays visible to `knownAt` exactly as it was stored.
let nowIso = '2026-12-06T12:00:00.000Z'
const clock = createPinnedClock('2026-12-06', { now: () => new Date(nowIso) })
const tick = (): void => {
  nowIso = new Date(Date.parse(nowIso) + 60_000).toISOString()
}

describe('employee writes', () => {
  let t: TestApp
  let asHr: Caller
  let asOwner: Caller
  let asEmployee: Caller

  let engineering: string
  let sales: string
  let payScheduleId: string
  let appAccessId: string
  let priya: Employee
  let dana: Employee
  let ana: Employee
  let alice: Employee
  const policyNames = new Map<string, string>()

  const employeeNamed = async (companyId: string, email: string): Promise<Employee> => {
    const employee = await getEmployeeByEmail(t.db, companyId, email)
    if (employee === undefined) throw new Error(`the seed has no ${email}`)
    return employee
  }

  const departmentNamed = async (name: string): Promise<string> => {
    const department = (await listLiveDepartments(t.db, SEED_COMPANY_ID)).find(
      (row) => row.name === name,
    )
    if (department === undefined) throw new Error(`the seed has no ${name} department`)
    return department.id
  }

  const policyName = (policyId: string): string => policyNames.get(policyId) ?? policyId

  const namesOf = (policyIds: readonly string[]): string[] => policyIds.map(policyName).toSorted()

  const queuedJob = async (scopeKey: string): Promise<RecomputeJob | undefined> =>
    (await listQueuedJobs(t.db, SEED_COMPANY_ID)).find((job) => job.scopeKey === scopeKey)

  const eventsOf = (entityId: string) =>
    listEventsForEntity(t.db, SEED_COMPANY_ID, 'employee', entityId)

  const hireAttributes = (extra: Record<string, unknown> = {}) => ({
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'CA',
    departmentId: engineering,
    positionType: 'ic',
    positionLevel: 50,
    workMode: 'office',
    ...extra,
  })

  const previewHire = async (attributes: object, validFrom: string) => {
    const res = await asHr('/api/employees/preview', postJson({ attributes, validFrom }))
    expect(res.status).toBe(200)
    return bodyOf<EmployeePreviewResponse>(res)
  }

  const previewVersionAs = async (caller: Caller, employeeId: string, body: object) => {
    const res = await caller(`/api/employees/${employeeId}/versions/preview`, postJson(body))
    expect(res.status).toBe(200)
    const preview = await bodyOf<VersionPreviewResponse>(res)
    expect(VersionPreviewResponseSchema.safeParse(preview).success).toBe(true)
    return preview
  }

  const saveVersionAs = (caller: Caller, employeeId: string, body: object) =>
    caller(`/api/employees/${employeeId}/versions`, postJson(body))

  const previewOffboard = async (employeeId: string, lastDay: string) => {
    const res = await asHr(`/api/employees/${employeeId}/offboard/preview`, postJson({ lastDay }))
    expect(res.status).toBe(200)
    const preview = await bodyOf<OffboardPreviewResponse>(res)
    expect(OffboardPreviewResponseSchema.safeParse(preview).success).toBe(true)
    return preview
  }

  beforeAll(async () => {
    t = await createTestApp({ clock })
    await seed({ db: t.db, clock, logger: createSilentLogger(), auth: t.auth })

    asHr = asUser(t.app, await signIn(t.app, 'hr@acme.test', SEED_PASSWORD))
    asOwner = asUser(t.app, await signIn(t.app, 'owner@acme.test', SEED_PASSWORD))
    asEmployee = asUser(t.app, await signIn(t.app, 'priya@acme.test', SEED_PASSWORD))

    engineering = await departmentNamed('Engineering')
    sales = await departmentNamed('Sales')
    priya = await employeeNamed(SEED_COMPANY_ID, 'priya@acme.test')
    dana = await employeeNamed(SEED_COMPANY_ID, 'dana@acme.test')
    ana = await employeeNamed(SEED_COMPANY_ID, 'ana@acme.test')
    alice = await employeeNamed(GLOBEX_COMPANY_ID, 'alice@globex.test')

    const paySchedule = await getCategoryByKey(t.db, SEED_COMPANY_ID, 'pay_schedule')
    const appAccess = await getCategoryByKey(t.db, SEED_COMPANY_ID, 'app_access')
    if (paySchedule === undefined || appAccess === undefined) {
      throw new Error('the seed is missing a category')
    }
    payScheduleId = paySchedule.id
    appAccessId = appAccess.id

    for (const category of [paySchedule, appAccess]) {
      for (const policy of await listLivePoliciesForCategory(t.db, SEED_COMPANY_ID, category.id)) {
        policyNames.set(policy.id, policy.name)
      }
    }
  })

  afterAll(async () => {
    await t.close()
  })

  describe('A3: a new hire starting 2027-01-05', () => {
    it('previews the policies the hire would get', async () => {
      const preview = await previewHire(hireAttributes(), '2027-01-05')

      expect(EmployeePreviewResponseSchema.safeParse(preview).success).toBe(true)
      expect(preview.date).toBe('2027-01-05')
      expect(
        namesOf(decisionOf(preview.categories, payScheduleId).policies.map((p) => p.policyId)),
      ).toEqual(['Semi-monthly'])
      expect(preview.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    })

    it('creates the hire, its audit event and one job capped at today', async () => {
      const preview = await previewHire(hireAttributes(), '2027-01-05')
      const res = await asHr(
        '/api/employees',
        postJson({
          fullName: 'Nora Quinn',
          email: 'nora@acme.test',
          attributes: hireAttributes(),
          validFrom: '2027-01-05',
          fingerprint: preview.fingerprint,
        }),
      )
      expect(res.status).toBe(201)
      const created = await bodyOf<CreateEmployeeResponse>(res)
      expect(CreateEmployeeResponseSchema.safeParse(created).success).toBe(true)

      expect(created.employee.fullName).toBe('Nora Quinn')
      expect(created.employee.email).toBe('nora@acme.test')
      expect(created.version.validFrom).toBe('2027-01-05')
      expect(created.version.validTo).toBeNull()
      expect(created.version.hireDate).toBe('2027-01-05')
      expect(created.version.supersededAt).toBeNull()

      const versions = await bodyOf<EmployeeVersionList>(
        await asHr(`/api/employees/${created.employee.id}/versions`),
      )
      expect(versions.items).toHaveLength(1)
      expect(versions.items[0]?.validFrom).toBe('2027-01-05')

      const events = await eventsOf(created.employee.id)
      expect(events.map((event) => event.action)).toEqual(['employee.created'])

      const job = await queuedJob(`emp:${created.employee.id}`)
      expect(job?.scope).toEqual({
        type: 'employees',
        ids: [created.employee.id],
        from: '2026-12-06',
      })
      expect(job?.causeEventId).toBe(events[0]?.id)
      expect(created.jobId).toBe(job?.id)
    })

    it('refuses the same email twice', async () => {
      const preview = await previewHire(hireAttributes(), '2027-01-05')
      const body = {
        fullName: 'Nora Quinn',
        email: 'nora@acme.test',
        attributes: hireAttributes(),
        validFrom: '2027-01-05',
        fingerprint: preview.fingerprint,
      }

      const res = await asHr('/api/employees', postJson(body))
      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('duplicate')

      const employees = (await listEmployees(t.db, SEED_COMPANY_ID)).filter(
        (row) => row.email === 'nora@acme.test',
      )
      expect(employees).toHaveLength(1)
    })

    it('refuses a fingerprint the preview did not hand out', async () => {
      const res = await asHr(
        '/api/employees',
        postJson({
          fullName: 'Zero Print',
          email: 'zero-print@acme.test',
          attributes: hireAttributes(),
          validFrom: '2027-01-05',
          fingerprint: STALE,
        }),
      )

      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('stale_preview')
      expect(
        await getEmployeeByEmail(t.db, SEED_COMPANY_ID, 'zero-print@acme.test'),
      ).toBeUndefined()
    })

    it('refuses a hire without a department', async () => {
      const withoutDepartment = {
        employmentType: 'full_time',
        payType: 'salaried',
        country: 'US',
        positionType: 'ic',
        positionLevel: 50,
        workMode: 'office',
      }
      const res = await asHr(
        '/api/employees/preview',
        postJson({ attributes: withoutDepartment, validFrom: '2027-01-05' }),
      )

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('validation_error')
      expect(problem.errors?.map((field) => field.path)).toContain('body.attributes.departmentId')
    })

    it('refuses a department that is not in the company', async () => {
      const res = await asHr(
        '/api/employees/preview',
        postJson({
          attributes: hireAttributes({ departmentId: uuidv7() }),
          validFrom: '2027-01-05',
        }),
      )

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('unknown_reference')
      expect(problem.errors?.map((field) => field.path)).toEqual(['body.attributes.departmentId'])
    })

    it('refuses a hire whose preview went stale after a rule write', async () => {
      const preview = await previewHire(hireAttributes(), '2027-01-05')
      const rule = await insertRule(t.db, SEED_COMPANY_ID, {
        id: uuidv7(),
        name: 'Stale probe',
        createdAt: clock.now(),
        updatedAt: clock.now(),
      })
      await insertRuleVersion(t.db, SEED_COMPANY_ID, {
        id: uuidv7(),
        ruleId: rule.id,
        version: 1,
        validFrom: '2027-01-01',
        validTo: null,
        priority: null,
        recordedAt: clock.now(),
        supersededAt: null,
        createdBy: null,
        createdAt: clock.now(),
        updatedAt: clock.now(),
      })

      const res = await asHr(
        '/api/employees',
        postJson({
          fullName: 'Stale Probe',
          email: 'stale-probe@acme.test',
          attributes: hireAttributes(),
          validFrom: '2027-01-05',
          fingerprint: preview.fingerprint,
        }),
      )

      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('stale_preview')
      expect(
        await getEmployeeByEmail(t.db, SEED_COMPANY_ID, 'stale-probe@acme.test'),
      ).toBeUndefined()
    })

    it('queues the manager as well when the hire names one', async () => {
      const attributes = hireAttributes({ managerId: ana.id })
      const preview = await previewHire(attributes, '2027-01-05')
      const res = await asHr(
        '/api/employees',
        postJson({
          fullName: 'Amir Haddad',
          email: 'amir@acme.test',
          attributes,
          validFrom: '2027-01-05',
          fingerprint: preview.fingerprint,
        }),
      )
      expect(res.status).toBe(201)
      const created = await bodyOf<CreateEmployeeResponse>(res)

      const own = await queuedJob(`emp:${created.employee.id}`)
      const manager = await queuedJob(`emp:${ana.id}`)
      expect(own?.scope).toEqual({
        type: 'employees',
        ids: [created.employee.id],
        from: '2026-12-06',
      })
      expect(manager?.scope).toEqual({ type: 'employees', ids: [ana.id], from: '2026-12-06' })
    })
  })

  describe('A2: two HR users preview the same employee', () => {
    it('makes the second save wait for a fresh preview', async () => {
      const first = await previewVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { positionLevel: 60 },
        validFrom: '2027-01-01',
      })

      const ownerPreview = await previewVersionAs(asOwner, priya.id, {
        mode: 'change',
        attributes: { workMode: 'remote' },
        validFrom: '2027-02-01',
      })
      const ownerSave = await saveVersionAs(asOwner, priya.id, {
        mode: 'change',
        attributes: { workMode: 'remote' },
        validFrom: '2027-02-01',
        fingerprint: ownerPreview.fingerprint,
      })
      expect(ownerSave.status).toBe(201)
      tick()

      const stale = await saveVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { positionLevel: 60 },
        validFrom: '2027-01-01',
        fingerprint: first.fingerprint,
      })
      expect(stale.status).toBe(409)
      expect((await problemOf(stale)).code).toBe('stale_preview')

      const second = await previewVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { positionLevel: 60 },
        validFrom: '2027-01-01',
      })
      const fresh = await saveVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { positionLevel: 60 },
        validFrom: '2027-01-01',
        fingerprint: second.fingerprint,
      })
      expect(fresh.status).toBe(201)
      tick()
    })
  })

  describe('version writes', () => {
    it('previews the app access a department move takes away', async () => {
      const preview = await previewVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { departmentId: sales },
        validFrom: '2027-01-01',
      })

      expect(preview.fingerprint).toMatch(/^[0-9a-f]{64}$/)
      expect(preview.changes).toHaveLength(1)
      const change = preview.changes[0]
      expect(change?.categoryId).toBe(appAccessId)
      expect(change?.date).toBe('2027-01-01')
      expect(namesOf(change?.fromPolicyIds ?? [])).toEqual(['Figma', 'GitHub', 'Slack'])
      expect(namesOf(change?.toPolicyIds ?? [])).toEqual(['Salesforce', 'Slack'])
    })

    it('refuses to replay the same save with the fingerprint it just used', async () => {
      const preview = await previewVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { workMode: 'hybrid' },
        validFrom: '2027-03-01',
      })
      const body = {
        mode: 'change',
        attributes: { workMode: 'hybrid' },
        validFrom: '2027-03-01',
        fingerprint: preview.fingerprint,
      }

      const saved = await saveVersionAs(asHr, priya.id, body)
      expect(saved.status).toBe(201)
      const written = await bodyOf<VersionWriteResponse>(saved)
      expect(VersionWriteResponseSchema.safeParse(written).success).toBe(true)
      expect(written.version.validFrom).toBe('2027-03-01')
      expect(written.version.workMode).toBe('hybrid')

      const events = await eventsOf(priya.id)
      expect(events.map((event) => event.action)).toContain('employee.version_changed')
      tick()

      const replay = await saveVersionAs(asHr, priya.id, body)
      expect(replay.status).toBe(409)
      expect((await problemOf(replay)).code).toBe('stale_preview')
    })

    it('refuses a manager chain that loops back to the employee', async () => {
      const res = await asHr(
        `/api/employees/${ana.id}/versions/preview`,
        postJson({
          mode: 'change',
          attributes: { managerId: dana.id },
          validFrom: '2026-12-06',
        }),
      )

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('manager_cycle')
    })

    it('refuses to make an employee their own manager', async () => {
      const res = await saveVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { managerId: priya.id },
        validFrom: '2027-04-01',
        fingerprint: STALE,
      })

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('manager_cycle')
    })

    it('refuses a manager who is not an employee of the company', async () => {
      const res = await asHr(
        `/api/employees/${priya.id}/versions/preview`,
        postJson({ mode: 'change', attributes: { managerId: uuidv7() }, validFrom: '2027-04-01' }),
      )

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('unknown_reference')
      expect(problem.errors?.map((field) => field.path)).toEqual(['body.attributes.managerId'])
    })

    it('refuses a range that ends before it starts', async () => {
      const res = await asHr(
        `/api/employees/${priya.id}/versions/preview`,
        postJson({
          mode: 'change',
          attributes: { state: 'TX' },
          validFrom: '2027-05-01',
          validTo: '2027-05-01',
        }),
      )

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('validation_error')
    })

    it('answers 404 for an employee of another company', async () => {
      const res = await asHr(
        `/api/employees/${alice.id}/versions/preview`,
        postJson({ mode: 'change', attributes: { state: 'TX' }, validFrom: '2027-05-01' }),
      )

      expect(res.status).toBe(404)
    })
  })

  describe('C2: a wrong state corrected after the fact', () => {
    it('keeps the wrong row, replaces it and answers by instant', async () => {
      const wrongPreview = await previewVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { state: 'TX' },
        validFrom: '2026-07-01',
      })
      const wrongSave = await saveVersionAs(asHr, priya.id, {
        mode: 'change',
        attributes: { state: 'TX' },
        validFrom: '2026-07-01',
        fingerprint: wrongPreview.fingerprint,
      })
      expect(wrongSave.status).toBe(201)
      const wrong = await bodyOf<VersionWriteResponse>(wrongSave)
      expect(wrong.version.state).toBe('TX')
      tick()

      const fixPreview = await previewVersionAs(asHr, priya.id, {
        mode: 'correction',
        attributes: { state: 'CA' },
        validFrom: '2026-07-01',
      })
      const fixSave = await saveVersionAs(asHr, priya.id, {
        mode: 'correction',
        attributes: { state: 'CA' },
        validFrom: '2026-07-01',
        fingerprint: fixPreview.fingerprint,
      })
      expect(fixSave.status).toBe(201)
      const fixed = await bodyOf<VersionWriteResponse>(fixSave)
      expect(fixed.version.state).toBe('CA')
      expect(fixed.version.validFrom).toBe('2026-07-01')
      expect(fixed.version.validTo).toBeNull()
      tick()

      const events = await eventsOf(priya.id)
      expect(events.map((event) => event.action)).toContain('employee.version_corrected')

      const history = await bodyOf<EmployeeVersionList>(
        await asHr(`/api/employees/${priya.id}/versions?includeSuperseded=true`),
      )
      const kept = history.items.find((version) => version.id === wrong.version.id)
      expect(kept?.state).toBe('TX')
      expect(kept?.supersededAt).not.toBeNull()

      const today = await bodyOf<EmployeeDetail>(
        await asHr(`/api/employees/${priya.id}?asOf=2026-08-01`),
      )
      expect(today.version?.state).toBe('CA')

      const asKnown = await bodyOf<EmployeeDetail>(
        await asHr(
          `/api/employees/${priya.id}?asOf=2026-08-01&knownAt=${encodeURIComponent(
            wrong.version.recordedAt,
          )}`,
        ),
      )
      expect(asKnown.version?.state).toBe('TX')

      const job = await queuedJob(`emp:${priya.id}`)
      expect(job?.scope).toEqual({ type: 'employees', ids: [priya.id], from: '2026-07-01' })
    })
  })

  describe('C3: offboarding Dana', () => {
    it('ends her version after her last day and recomputes her manager too', async () => {
      const preview = await previewOffboard(dana.id, '2026-12-31')
      expect(preview.fingerprint).toMatch(/^[0-9a-f]{64}$/)

      const body = { lastDay: '2026-12-31', fingerprint: preview.fingerprint }
      const res = await asHr(`/api/employees/${dana.id}/offboard`, postJson(body))
      expect(res.status).toBe(200)
      const offboarded = await bodyOf<OffboardResponse>(res)
      expect(OffboardResponseSchema.safeParse(offboarded).success).toBe(true)

      const replay = await asHr(`/api/employees/${dana.id}/offboard`, postJson(body))
      expect(replay.status).toBe(409)
      expect((await problemOf(replay)).code).toBe('stale_preview')

      const versions = await bodyOf<EmployeeVersionList>(
        await asHr(`/api/employees/${dana.id}/versions`),
      )
      expect(versions.items).toHaveLength(1)
      expect(versions.items[0]?.validFrom).toBe('2025-02-03')
      expect(versions.items[0]?.validTo).toBe('2027-01-01')

      const events = await eventsOf(dana.id)
      expect(events.map((event) => event.action)).toEqual(['employee.offboarded'])

      const own = await queuedJob(`emp:${dana.id}`)
      const manager = await queuedJob(`emp:${ana.id}`)
      expect(own?.scope).toEqual({ type: 'employees', ids: [dana.id], from: '2026-12-06' })
      expect(manager?.scope).toEqual({ type: 'employees', ids: [ana.id], from: '2026-12-06' })
      expect(own?.causeEventId).toBe(events[0]?.id)
      expect(offboarded.jobId).toBe(own?.id)
      tick()
    })

    it('refuses a last day before she was employed', async () => {
      const res = await asHr(
        `/api/employees/${dana.id}/offboard`,
        postJson({ lastDay: '2025-02-02', fingerprint: STALE }),
      )

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('not_employed')
    })

    it('refuses an offboarding preview on a day no version covers', async () => {
      const res = await asHr(
        `/api/employees/${dana.id}/offboard/preview`,
        postJson({ lastDay: '2020-01-01' }),
      )

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('not_employed')
    })
  })

  describe('access', () => {
    it('answers 401 without a session', async () => {
      const preview = await previewHire(hireAttributes(), '2027-06-01')
      const res = await t.app.request(
        '/api/employees',
        postJson({
          fullName: 'Anonymous Hire',
          email: 'anonymous@acme.test',
          attributes: hireAttributes(),
          validFrom: '2027-06-01',
          fingerprint: preview.fingerprint,
        }),
      )

      expect(res.status).toBe(401)
    })

    it('answers 403 for an employee-role caller', async () => {
      const preview = await previewHire(hireAttributes(), '2027-06-01')
      const res = await asEmployee(
        '/api/employees',
        postJson({
          fullName: 'Sneaky Hire',
          email: 'sneaky@acme.test',
          attributes: hireAttributes(),
          validFrom: '2027-06-01',
          fingerprint: preview.fingerprint,
        }),
      )

      expect(res.status).toBe(403)
      expect((await problemOf(res)).code).toBe('forbidden')
    })
  })
})
