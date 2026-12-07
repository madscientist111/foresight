import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProblemDetails } from '@foresight/contracts'
import type { AppDeps } from '../src/app.js'
import type { ResolveSession, Role } from '../src/api/context.js'
import type { DbHandle } from '../src/db/client.js'
import { createTestApp, type TestApp } from './helpers/app.js'
import { createTestDb } from './helpers/db.js'

type Hooks = NonNullable<AppDeps['pipelineTestHooks']>
type LoadedWidget = ReturnType<Hooks['findWidget']>

const jsonRequest = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const sessionAs =
  (role: Role): ResolveSession =>
  async () => ({
    user: { id: `u-${role}`, email: `${role}@example.test` },
    companyId: 'c1',
    role,
  })

describe('request pipeline order', () => {
  let db: DbHandle
  let anonymousApp: TestApp
  let employeeApp: TestApp
  let ownerApp: TestApp

  let stages: string[] = []
  let widget: LoadedWidget = null

  const hooks: Hooks = {
    onStage: (stage) => {
      stages.push(stage)
    },
    findWidget: (id) => (widget === null ? null : { ...widget, id }),
  }

  beforeAll(async () => {
    db = await createTestDb()
    const shared: Pick<AppDeps, 'db' | 'dbKind' | 'pipelineTestHooks'> = {
      db: db.db,
      dbKind: 'pglite',
      pipelineTestHooks: hooks,
    }
    anonymousApp = await createTestApp(shared)
    employeeApp = await createTestApp({ ...shared, resolveSession: sessionAs('employee') })
    ownerApp = await createTestApp({ ...shared, resolveSession: sessionAs('owner') })
  })

  afterAll(async () => {
    await anonymousApp.close()
    await employeeApp.close()
    await ownerApp.close()
    await db.close()
  })

  it('records no stage when validation fails', async () => {
    stages = []
    widget = { id: 'w1', status: 'open' }
    const res = await ownerApp.app.request('/api/_test/pipeline/w1', jsonRequest({}))
    expect(res.status).toBe(422)
    expect(stages).toEqual([])
  })

  it('stops at the session stage without a session', async () => {
    stages = []
    widget = { id: 'w1', status: 'open' }
    const res = await anonymousApp.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' }))
    expect(res.status).toBe(401)
    expect(stages).toEqual(['session'])
  })

  it('stops at the role stage for the wrong role', async () => {
    stages = []
    widget = { id: 'w1', status: 'open' }
    const res = await employeeApp.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' }))
    expect(res.status).toBe(403)
    expect(stages).toEqual(['session', 'role'])
  })

  it('stops at the load stage when the record is missing', async () => {
    stages = []
    widget = null
    const res = await ownerApp.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' }))
    expect(res.status).toBe(404)
    const body = (await res.json()) as ProblemDetails
    expect(body.code).toBe('not_found')
    expect(stages).toEqual(['session', 'role', 'load'])
  })

  it('stops at the eligibility stage when the record is not eligible', async () => {
    stages = []
    widget = { id: 'w1', status: 'locked' }
    const res = await ownerApp.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' }))
    expect(res.status).toBe(409)
    const body = (await res.json()) as ProblemDetails
    expect(body.code).toBe('widget_locked')
    expect(stages).toEqual(['session', 'role', 'load', 'eligibility'])
  })

  it('runs every stage in order for a valid request', async () => {
    stages = []
    widget = { id: 'w1', status: 'open' }
    const res = await ownerApp.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: 'w1', name: 'x', status: 'open' })
    expect(stages).toEqual(['session', 'role', 'load', 'eligibility', 'controller'])
  })

  it('gives the same answer when the same request is repeated', async () => {
    widget = { id: 'w1', status: 'open' }
    const first = await ownerApp.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' }))
    const second = await ownerApp.app.request('/api/_test/pipeline/w1', jsonRequest({ name: 'x' }))
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(await first.json()).toEqual(await second.json())
  })

  it('reports the pinned demo date from the clock', async () => {
    const res = await ownerApp.app.request('/api/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok', today: '2026-12-06', db: 'pglite' })
  })

  it('follows the pinned clock when it moves forward', async () => {
    ownerApp.clock.setToday('2027-01-01')
    const res = await ownerApp.app.request('/api/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok', today: '2027-01-01', db: 'pglite' })
  })
})
