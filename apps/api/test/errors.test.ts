import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProblemDetails } from '@foresight/contracts'
import type { AppDeps } from '../src/app.js'
import type { DbHandle } from '../src/db/client.js'
import { createTestApp, type TestApp } from './helpers/app.js'
import { createTestDb } from './helpers/db.js'

const PROBLEM_TYPE_BASE = 'https://errors.foresight.dev/'

const jsonRequest = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

type ReadProblem = { header: string | null; body: ProblemDetails | null; problems: string[] }

/**
 * Checks the shared Problem Details contract without asserting, so every test can report the
 * whole contract in one place with its own `expect`.
 */
const readProblem = async (
  res: Response,
  expected: { status: number; code: string },
): Promise<ReadProblem> => {
  const problems: string[] = []
  const header = res.headers.get('x-request-id')
  const contentType = res.headers.get('content-type') ?? ''

  if (res.status !== expected.status) problems.push(`status ${res.status} != ${expected.status}`)
  if (!contentType.startsWith('application/problem+json')) {
    problems.push(`content-type "${contentType}" is not application/problem+json`)
  }
  if (typeof header !== 'string' || header === '') {
    problems.push(`x-request-id is missing (got ${String(header)})`)
  }

  let body: ProblemDetails | null = null
  try {
    body = (await res.json()) as ProblemDetails
  } catch {
    problems.push('body is not JSON')
  }
  if (body === null) return { header, body, problems }

  if (body.requestId !== header) problems.push(`body.requestId ${body.requestId} != ${header}`)
  if (body.status !== res.status) problems.push(`body.status ${body.status} != ${res.status}`)
  if (body.code !== expected.code) problems.push(`body.code ${body.code} != ${expected.code}`)
  if (body.type !== `${PROBLEM_TYPE_BASE}${body.code}`) problems.push(`body.type ${body.type}`)
  if (typeof body.title !== 'string' || body.title === '') problems.push('body.title is empty')

  return { header, body, problems }
}

type ProblemCase = {
  name: string
  send: () => Response | Promise<Response>
  status: number
  code: string
}

describe('A8: every error response is Problem Details with the request id', () => {
  let db: DbHandle
  let appDefault: TestApp
  let appLocked: TestApp
  let appEmployee: TestApp
  let appNoCompany: TestApp

  beforeAll(async () => {
    db = await createTestDb()
    const shared: Pick<AppDeps, 'db' | 'dbKind'> = { db: db.db, dbKind: 'pglite' }
    appDefault = await createTestApp(shared)
    appLocked = await createTestApp({
      ...shared,
      resolveSession: async () => ({
        user: { id: 'u1', email: 'a@b.c' },
        companyId: 'c1',
        role: 'hr_admin',
      }),
      pipelineTestHooks: { findWidget: (id) => ({ id, status: 'locked' }) },
    })
    appEmployee = await createTestApp({
      ...shared,
      resolveSession: async () => ({
        user: { id: 'u2', email: 'e@b.c' },
        companyId: 'c1',
        role: 'employee',
      }),
    })
    appNoCompany = await createTestApp({
      ...shared,
      resolveSession: async () => ({
        user: { id: 'u3', email: 'n@b.c' },
        companyId: null,
        role: 'hr_admin',
      }),
    })
  })

  afterAll(async () => {
    await appDefault.close()
    await appLocked.close()
    await appEmployee.close()
    await appNoCompany.close()
    await db.close()
  })

  const cases: ProblemCase[] = [
    {
      name: 'unknown route',
      send: () => appDefault.app.request('/api/does-not-exist'),
      status: 404,
      code: 'not_found',
    },
    {
      name: 'validation failure',
      send: () => appDefault.app.request('/api/_test/pipeline/w1', jsonRequest({ name: '' })),
      status: 422,
      code: 'validation_error',
    },
    {
      name: 'thrown AppError',
      send: () => appLocked.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' })),
      status: 409,
      code: 'widget_locked',
    },
    {
      name: 'unexpected exception',
      send: () => appDefault.app.request('/api/_test/boom'),
      status: 500,
      code: 'internal_error',
    },
    {
      name: 'no session',
      send: () => appDefault.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' })),
      status: 401,
      code: 'unauthenticated',
    },
    {
      name: 'wrong role',
      send: () => appEmployee.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' })),
      status: 403,
      code: 'forbidden',
    },
  ]

  it.each(cases)('$name -> $status $code', async ({ send, status, code }) => {
    const { problems } = await readProblem(await send(), { status, code })
    expect(problems).toEqual([])
  })

  it('field errors name the body location and message', async () => {
    const { body, problems } = await readProblem(
      await appDefault.app.request('/api/_test/pipeline/w1', jsonRequest({ name: '' })),
      { status: 422, code: 'validation_error' },
    )
    expect(problems).toEqual([])
    expect(Array.isArray(body?.errors)).toBe(true)

    const errors = body?.errors ?? []
    expect(errors.length).toBeGreaterThan(0)
    for (const error of errors) {
      expect(typeof error.path).toBe('string')
      expect(typeof error.message).toBe('string')
    }
    expect(errors.some((error) => error.path === 'body.name')).toBe(true)
  })

  it('strict request schemas refuse unknown fields', async () => {
    const { body, problems } = await readProblem(
      await appDefault.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x', extra: 1 })),
      { status: 422, code: 'validation_error' },
    )
    expect(problems).toEqual([])
    expect((body?.errors ?? []).length).toBeGreaterThan(0)
  })

  it('malformed JSON is a 400 invalid_json Problem Details', async () => {
    const { problems } = await readProblem(
      await appDefault.app.request('/api/_test/pipeline/w1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not json',
      }),
      { status: 400, code: 'invalid_json' },
    )
    expect(problems).toEqual([])
  })

  it('unexpected exceptions leak neither the message nor the stack', async () => {
    const secret = 'secret database password leaked'
    const { header, body, problems } = await readProblem(
      await appDefault.app.request('/api/_test/boom'),
      { status: 500, code: 'internal_error' },
    )
    expect(problems).toEqual([])
    expect(JSON.stringify(body)).not.toContain(secret)
    expect(body?.detail).not.toBe(secret)

    const errors = appDefault.logger.entries.filter(
      (entry) => entry.level === 'error' && entry.requestId === header,
    )
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.some((entry) => JSON.stringify(entry).includes(secret))).toBe(true)
  })

  it('a session without an active company is a 403 no_active_company', async () => {
    const { problems } = await readProblem(
      await appNoCompany.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' })),
      { status: 403, code: 'no_active_company' },
    )
    expect(problems).toEqual([])
  })
})
