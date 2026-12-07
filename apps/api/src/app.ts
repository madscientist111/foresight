import { OpenAPIHono } from '@hono/zod-openapi'
import { swaggerUI } from '@hono/swagger-ui'
import { bodyLimit } from 'hono/body-limit'
import type { Auth } from './auth/auth.js'
import { createResolveSession } from './auth/session.js'
import type { Db, DbKind } from './db/client.js'
import { employeeUserQueries } from './db/queries/employees.queries.js'
import { organizationQueries } from './db/queries/organization.queries.js'
import { userQueries } from './db/queries/user.queries.js'
import type { Clock } from './lib/clock.js'
import type { Logger } from './lib/logger.js'
import type { AppEnv, ResolveSession } from './api/context.js'
import { noSession } from './api/context.js'
import { accessLogMiddleware } from './api/middleware/logger.js'
import { onError, onNotFound, validationHook } from './api/middleware/error-boundary.js'
import { requestIdMiddleware } from './api/middleware/request-id.js'
import { createAuditRoutes } from './api/routes/audit.routes.js'
import { createEmployeeChangeRoutes } from './api/routes/employee-changes.routes.js'
import { createEmployeeRoutes } from './api/routes/employees.routes.js'
import { createFeedRoutes } from './api/routes/feed.routes.js'
import { createHealthRoutes } from './api/routes/health.routes.js'
import { createMeRoutes } from './api/routes/me.routes.js'
import { createMembershipRoutes } from './api/routes/memberships.routes.js'
import { createPoliciesReadRoutes } from './api/routes/policies-read.routes.js'
import { createReferenceRoutes } from './api/routes/reference.routes.js'
import { createRuleRoutes } from './api/routes/rules.routes.js'
import { createOverrideRoutes } from './api/routes/overrides.routes.js'
import { createCategoryDefaultRoutes } from './api/routes/category-defaults.routes.js'
import { canServeSpa, createStaticHandler } from './api/routes/static.js'
import { createTestRoutes, type PipelineTestHooks } from './api/routes/test.routes.js'
import { createNightlyRoutes } from './api/routes/nightly.routes.js'
import { createRecompute } from './recompute/index.js'
import { createNightly, type Nightly } from './nightly/index.js'
import type { DefineRouteDeps } from './define/wiring.js'
import type { ReadRouteDeps } from './read/wiring.js'
import { createMeService } from './services/me.service.js'

export type AppDeps = {
  db: Db
  dbKind: DbKind
  clock: Clock
  logger: Logger
  // The better-auth instance: when given, its handler is mounted and it resolves the session.
  auth?: Auth
  // How a request proves who it is; wins over `auth`, so a test can hand in its own resolver.
  resolveSession?: ResolveSession
  // Mounts /api/_test/* so tests can watch the request pipeline; never on in production.
  enableTestRoutes?: boolean
  pipelineTestHooks?: PipelineTestHooks
  // The built web app; null, unset or missing dir means the API serves no static files.
  webDistDir?: string | null
  // The nightly runner; built here when absent, so a test can hand in its own.
  nightly?: Nightly
}

// No request the API takes comes near this; it stops a huge body before JSON parsing.
const MAX_BODY_BYTES = 1024 * 1024

const OPENAPI_CONFIG = {
  openapi: '3.1.0',
  info: { title: 'Foresight API', version: '0.1.0' },
}

// Without auth there is no session store to read, so every request is anonymous.
const sessionResolverOf = (deps: AppDeps): ResolveSession =>
  deps.resolveSession ??
  (deps.auth ? createResolveSession({ auth: deps.auth, db: deps.db }) : noSession)

const createTestRoutesFor = (deps: AppDeps, resolveSession: ResolveSession): OpenAPIHono<AppEnv> =>
  createTestRoutes({
    resolveSession,
    hooks: deps.pipelineTestHooks ?? { findWidget: () => null },
  })

/**
 * Builds the whole HTTP surface. Order matters: request id first (every response carries it,
 * including errors), then the access log, then the error boundary, then better-auth's own
 * endpoints, then the routes, then the SPA fallback so unknown /api paths still end at the 404
 * boundary.
 */
export const createApp = (deps: AppDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook })
  const resolveSession = sessionResolverOf(deps)

  app.use('*', requestIdMiddleware({ logger: deps.logger }))
  app.use('*', accessLogMiddleware())
  // Bigger bodies are refused before anything reads them; the boundary maps the 413.
  app.use('/api/*', bodyLimit({ maxSize: MAX_BODY_BYTES }))

  app.onError(onError)
  app.notFound(onNotFound)

  if (deps.auth) {
    const auth = deps.auth
    app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw))
  }

  app.route('/', createHealthRoutes({ clock: deps.clock, dbKind: deps.dbKind, db: deps.db }))
  app.route(
    '/',
    createMeRoutes({
      resolveSession,
      meService: createMeService({
        db: deps.db,
        userQueries,
        organizationQueries,
        employeeUserQueries,
      }),
    }),
  )
  // The Define API: each factory builds its own service from these shared dependencies.
  const defineDeps: DefineRouteDeps = { resolveSession, db: deps.db, clock: deps.clock }
  app.route('/', createReferenceRoutes(defineDeps))
  app.route('/', createEmployeeRoutes(defineDeps))
  app.route('/', createEmployeeChangeRoutes(defineDeps))
  app.route('/', createMembershipRoutes(defineDeps))
  app.route('/', createRuleRoutes(defineDeps))
  app.route('/', createOverrideRoutes(defineDeps))
  app.route('/', createCategoryDefaultRoutes(defineDeps))
  // The read and audit API (Step 7): reads only, never writes.
  const readDeps: ReadRouteDeps = { resolveSession, db: deps.db, clock: deps.clock }
  app.route('/', createPoliciesReadRoutes(readDeps))
  app.route('/', createFeedRoutes(readDeps))
  app.route('/', createAuditRoutes(readDeps))
  app.route(
    '/',
    createNightlyRoutes({
      resolveSession,
      dbKind: deps.dbKind,
      nightly:
        deps.nightly ??
        createNightly({
          db: deps.db,
          clock: deps.clock,
          logger: deps.logger,
          recompute: createRecompute({ db: deps.db, clock: deps.clock, logger: deps.logger }),
        }),
    }),
  )
  if (deps.enableTestRoutes) app.route('/', createTestRoutesFor(deps, resolveSession))

  app.doc31('/api/openapi.json', OPENAPI_CONFIG)
  app.get('/api/docs', swaggerUI<AppEnv>({ url: '/api/openapi.json' }))

  if (canServeSpa(deps.webDistDir)) app.get('*', createStaticHandler(deps.webDistDir))

  return app
}
