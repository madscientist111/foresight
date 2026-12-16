import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProblemDetails } from '@foresight/contracts'
import { createTestApp, type TestApp } from './helpers/app.js'
import { asUser, signIn } from './helpers/auth.js'
import { createFixtures, type Builders, type CompanyRef } from './fixtures/index.js'

// Level 3 findings #4, #6, #7 and #8 (docs/working-notes/exploratory-findings.md): inputs that used to reach
// Postgres or the JSON encoder and came back as 500 now stop at the edge with a typed 4xx.

type Caller = ReturnType<typeof asUser>

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const expectProblem = async (
  res: Response,
  status: number,
  code: string,
): Promise<ProblemDetails> => {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toContain('application/problem+json')
  const problem = await problemOf(res)
  expect(problem.code).toBe(code)
  expect(problem.requestId).toBe(res.headers.get('x-request-id'))
  return problem
}

// A config object nested `depth` levels deep, built without recursion.
const nestedConfig = (depth: number): Record<string, unknown> => {
  const root: Record<string, unknown> = {}
  let node = root
  for (let level = 0; level < depth; level += 1) {
    const child: Record<string, unknown> = {}
    node.a = child
    node = child
  }
  return root
}

const attributes = {
  employmentType: 'full_time',
  payType: 'salaried',
  country: 'US',
  departmentId: '01900000-0000-7000-8000-000000000001',
  positionType: 'ic',
  positionLevel: 1,
  workMode: 'office',
}

describe('exploratory findings: edge inputs answer 4xx, never 500', () => {
  let t: TestApp
  let fx: Builders
  let co: CompanyRef
  let asHr: Caller
  let employeeId: string
  let categoryId: string
  let policyId: string

  beforeAll(async () => {
    t = await createTestApp()
    fx = createFixtures(t.db, { auth: t.auth })
    co = await fx.company({ name: 'Alpha', slug: 'alpha-explore' })
    const hr = await fx.user(co, {
      email: 'hr@alpha-explore.test',
      role: 'hr_admin',
      password: 'pw-hr-explore-123456',
    })
    asHr = asUser(t.app, await signIn(t.app, hr.email, hr.password))

    const employee = await fx.employee(co, {
      fullName: 'Sam Lee',
      versions: [{ validFrom: '2024-12-07' }],
    })
    employeeId = employee.id
    const category = await fx.category(co, { key: 'benefits', cardinality: 'many' })
    categoryId = category.id
    policyId = (await fx.policy(co, category, 'Security basics')).id
  })

  afterAll(async () => {
    await t.close()
  })

  describe('#4 year 0000 dates', () => {
    it('refuses year 0000 on a policies read', async () => {
      const res = await asHr(`/api/employees/${employeeId}/policies?date=0000-01-01`)
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.[0]?.path).toBe('query.date')
    })

    it('refuses year 0000 in a hire preview', async () => {
      const res = await asHr(
        '/api/employees/preview',
        postJson({ attributes, validFrom: '0000-01-01' }),
      )
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.map((error) => error.path)).toContain('body.validFrom')
    })

    it('refuses year 0000 on an override', async () => {
      const res = await asHr(
        '/api/overrides',
        postJson({
          employeeId,
          policyId,
          kind: 'pin',
          validFrom: '0000-01-01',
          reason: 'edge year',
        }),
      )
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.map((error) => error.path)).toContain('body.validFrom')
    })

    it('refuses year 0099 too, which our date maths cannot read', async () => {
      const res = await asHr(`/api/employees/${employeeId}/policies?date=0099-12-31`)
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.[0]?.path).toBe('query.date')
    })

    it('still answers a far but valid date', async () => {
      const res = await asHr(`/api/employees/${employeeId}/policies?date=9999-12-31`)
      expect(res.status).toBe(200)
    })
  })

  describe('#6 NUL bytes in text', () => {
    it('refuses a NUL byte in a department name and writes nothing', async () => {
      const departmentNames = async (): Promise<string[]> => {
        const list = await asHr('/api/departments?limit=500')
        expect(list.status).toBe(200)
        return ((await list.json()) as { items: Array<{ name: string }> }).items.map(
          (item) => item.name,
        )
      }
      const before = await departmentNames()

      const res = await asHr('/api/departments', postJson({ name: 'a\u0000b' }))
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.[0]?.path).toBe('body.name')

      // A repeat is refused the same way, and neither attempt wrote a row.
      const again = await asHr('/api/departments', postJson({ name: 'a\u0000b' }))
      await expectProblem(again, 422, 'validation_error')
      expect(await departmentNames()).toEqual(before)
    })

    it('refuses a NUL byte in a list query', async () => {
      const employees = await asHr('/api/employees?query=%00')
      const problem = await expectProblem(employees, 422, 'validation_error')
      expect(problem.errors?.[0]?.path).toBe('query.query')

      const departments = await asHr('/api/departments?query=x%00y')
      await expectProblem(departments, 422, 'validation_error')
    })

    it('refuses a NUL byte in an override reason', async () => {
      const res = await asHr(
        '/api/overrides',
        postJson({
          employeeId,
          policyId,
          kind: 'pin',
          validFrom: '2026-01-01',
          reason: 'bad\u0000reason',
        }),
      )
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.map((error) => error.path)).toContain('body.reason')
    })

    it('refuses a NUL byte inside a policy config string', async () => {
      const res = await asHr(
        '/api/policies',
        postJson({ categoryId, name: 'Nul config', config: { note: 'a\u0000b' } }),
      )
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.[0]?.path).toBe('body.config')
    })
  })

  describe('#7 content type', () => {
    it('answers 415 unsupported_media_type to a text/plain body on a JSON route', async () => {
      const res = await asHr('/api/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ name: 'Plain text' }),
      })
      const problem = await expectProblem(res, 415, 'unsupported_media_type')
      expect(problem.status).toBe(415)
    })
  })

  describe('#8 deep and huge bodies', () => {
    it('refuses a policy config nested 5,000 levels deep', async () => {
      // Written as text: the body is what a hostile client sends, not something we stringify.
      const depth = 5000
      const config = `${'{"a":'.repeat(depth)}{}${'}'.repeat(depth)}`
      const res = await asHr('/api/policies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: `{"categoryId":"${categoryId}","name":"Deep config","config":${config}}`,
      })
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.[0]?.path).toBe('body.config')
    })

    it('refuses a policy config over 16K characters of JSON', async () => {
      const res = await asHr(
        '/api/policies',
        postJson({ categoryId, name: 'Big config', config: { blob: 'x'.repeat(17_000) } }),
      )
      const problem = await expectProblem(res, 422, 'validation_error')
      expect(problem.errors?.[0]?.path).toBe('body.config')
    })

    it('keeps a modest config nested 10 levels deep', async () => {
      const res = await asHr(
        '/api/policies',
        postJson({ categoryId, name: 'Fine config', config: nestedConfig(9) }),
      )
      expect(res.status).toBe(201)
    })

    it('answers 413 payload_too_large to a 2 MB body', async () => {
      const res = await asHr(
        '/api/departments',
        postJson({ name: 'Huge', padding: 'x'.repeat(2 * 1024 * 1024) }),
      )
      const problem = await expectProblem(res, 413, 'payload_too_large')
      expect(problem.requestId).toBeTruthy()
    })
  })
})
