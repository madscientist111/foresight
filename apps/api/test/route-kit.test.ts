import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import { describe, expect, it } from 'vitest'
import type { ProblemDetails } from '@foresight/contracts'
import { ProblemDetailsSchema } from '@foresight/contracts'
import { hrOnly } from '../src/api/access.js'
import type { AppEnv, ResolveSession, Role } from '../src/api/context.js'
import { noSession } from '../src/api/context.js'
import { conflict, isAppError, type AppError } from '../src/api/errors.js'
import { onError, onNotFound } from '../src/api/middleware/error-boundary.js'
import { requestIdMiddleware } from '../src/api/middleware/request-id.js'
import {
  actorOf,
  companyIdOf,
  createPipeline,
  jsonBody,
  jsonResponse,
  problemResponses,
  validBody,
} from '../src/api/route-kit.js'
import { createCapturingLogger } from '../src/lib/logger.js'

type Widget = { id: string; status: 'open' | 'locked' }

const WidgetParamsSchema = z.strictObject({ id: z.string().min(1) })

const WidgetBodySchema = z.strictObject({ name: z.string().min(1) })

const WidgetResponseSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  status: z.enum(['open', 'locked']),
  companyId: z.string(),
})

const WhoAmIResponseSchema = z.strictObject({ companyId: z.string(), userId: z.string() })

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

/** The value a synchronous call throws; the assertions below read its status and code. */
const thrownBy = (run: () => unknown): AppError => {
  try {
    run()
  } catch (error) {
    if (isAppError(error)) return error
    throw error
  }
  throw new Error('expected the call to throw')
}

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

/**
 * A two-route app on the kit: one route loads a widget and runs an eligibility check, the other
 * proves a pipeline without `load` still types the session variables.
 */
const createWidgetApp = (deps: {
  resolveSession: ResolveSession
  widgets: Map<string, Widget>
  onController: () => void
}): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  app.use('*', requestIdMiddleware({ logger: createCapturingLogger() }))
  app.onError(onError)
  app.notFound(onNotFound)

  const pipeline = createPipeline(deps.resolveSession)

  const widgetRequest = {
    params: WidgetParamsSchema,
    body: jsonBody(WidgetBodySchema),
  } satisfies RouteConfig['request']

  const widgetRoute = createRoute({
    method: 'post',
    path: '/api/_test/widgets/{id}',
    hide: true,
    request: widgetRequest,
    middleware: pipeline({
      request: widgetRequest,
      role: hrOnly,
      load: { key: 'widget', by: ({ id }) => deps.widgets.get(id) },
      eligibility: [
        ({ record }) => {
          if (record.status === 'locked') throw conflict('widget_locked', 'Widget is locked')
        },
      ],
    }),
    responses: {
      200: jsonResponse('The loaded widget with the submitted name', WidgetResponseSchema),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(widgetRoute, async (c) => {
    deps.onController()

    const body = await validBody(c, WidgetBodySchema)
    const widget = c.var.widget

    return c.json(
      { id: widget.id, name: body.name, status: widget.status, companyId: c.var.companyId },
      200,
    )
  })

  const whoAmIRoute = createRoute({
    method: 'get',
    path: '/api/_test/whoami',
    hide: true,
    middleware: pipeline({ role: hrOnly }),
    responses: {
      200: jsonResponse('The active company and the signed-in user', WhoAmIResponseSchema),
      ...problemResponses(401, 403),
    },
  })

  app.openapi(whoAmIRoute, (c) => c.json({ companyId: companyIdOf(c), userId: c.var.user.id }, 200))

  return app
}

describe('route kit pipeline', () => {
  const widgets = new Map<string, Widget>()
  let controllerRuns = 0

  const onController = (): void => {
    controllerRuns += 1
  }

  const anonymousApp = createWidgetApp({ resolveSession: noSession, widgets, onController })
  const employeeApp = createWidgetApp({
    resolveSession: sessionAs('employee'),
    widgets,
    onController,
  })
  const ownerApp = createWidgetApp({ resolveSession: sessionAs('owner'), widgets, onController })

  const openWidget = (): void => {
    controllerRuns = 0
    widgets.clear()
    widgets.set('w1', { id: 'w1', status: 'open' })
  }

  it('answers 422 for an invalid body before asking who the caller is', async () => {
    openWidget()
    const res = await anonymousApp.request('/api/_test/widgets/w1', jsonRequest({}))

    expect(res.status).toBe(422)
    const body = await problemOf(res)
    expect(body.code).toBe('validation_error')
    expect(body.errors?.map((error) => error.path)).toContain('body.name')
    expect(controllerRuns).toBe(0)
  })

  it('answers 401 without a session', async () => {
    openWidget()
    const res = await anonymousApp.request('/api/_test/widgets/w1', jsonRequest({ name: 'x' }))

    expect(res.status).toBe(401)
    expect((await problemOf(res)).code).toBe('unauthenticated')
    expect(controllerRuns).toBe(0)
  })

  it('answers 403 for a role the route does not allow', async () => {
    openWidget()
    const res = await employeeApp.request('/api/_test/widgets/w1', jsonRequest({ name: 'x' }))

    expect(res.status).toBe(403)
    expect((await problemOf(res)).code).toBe('forbidden')
    expect(controllerRuns).toBe(0)
  })

  it('answers 404 when the loader finds nothing', async () => {
    openWidget()
    const res = await ownerApp.request('/api/_test/widgets/w404', jsonRequest({ name: 'x' }))

    expect(res.status).toBe(404)
    expect((await problemOf(res)).code).toBe('not_found')
    expect(controllerRuns).toBe(0)
  })

  it('stops at the eligibility check and never runs the controller', async () => {
    openWidget()
    widgets.set('w1', { id: 'w1', status: 'locked' })

    const res = await ownerApp.request('/api/_test/widgets/w1', jsonRequest({ name: 'x' }))

    expect(res.status).toBe(409)
    expect((await problemOf(res)).code).toBe('widget_locked')
    expect(controllerRuns).toBe(0)
  })

  it('runs every stage and hands the controller the loaded record and the company', async () => {
    openWidget()
    const res = await ownerApp.request('/api/_test/widgets/w1', jsonRequest({ name: 'Ada' }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: 'w1',
      name: 'Ada',
      status: 'open',
      companyId: 'c1',
    })
    expect(controllerRuns).toBe(1)
  })

  it('types the session variables for a pipeline without a load', async () => {
    const res = await ownerApp.request('/api/_test/whoami')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ companyId: 'c1', userId: 'u-owner' })
  })

  it('refuses the same request for an employee when the route is HR only', async () => {
    const res = await employeeApp.request('/api/_test/whoami')

    expect(res.status).toBe(403)
    expect((await problemOf(res)).code).toBe('forbidden')
  })
})

describe('route kit helpers', () => {
  it('builds problem responses for exactly the statuses it was given', () => {
    const responses = problemResponses(401, 404)

    expect(Object.keys(responses).toSorted()).toEqual(['401', '404'])
    expect(responses[401].description).toBe('Not signed in')
    expect(responses[404].description).toBe('Not found in your company')
    expect(responses[404].content['application/problem+json'].schema).toBe(ProblemDetailsSchema)
  })

  it('refuses a context without an active company', () => {
    const error = thrownBy(() => companyIdOf({ var: { companyId: null } }))

    expect(error.status).toBe(403)
    expect(error.code).toBe('no_active_company')
    expect(companyIdOf({ var: { companyId: 'c1' } })).toBe('c1')
  })

  it('refuses a context without a session user', () => {
    const error = thrownBy(() => actorOf({ var: { user: null } }))

    expect(error.status).toBe(401)
    expect(error.code).toBe('unauthenticated')
  })
})
