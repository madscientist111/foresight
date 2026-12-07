import type { RouteConfig } from '@hono/zod-openapi'
import type { Context, Env, MiddlewareHandler } from 'hono'
import type { ZodType } from 'zod'
import type { FieldError } from '@foresight/contracts'
import type { AppContext, AppEnv, ResolveSession, Role, SessionUser } from './context.js'
import {
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  unprocessable,
  zodIssuesToFieldErrors,
} from './errors.js'

/**
 * Hono's Context is invariant in its variables, so a middleware that narrows `c.var` cannot hand
 * its context to callbacks typed against the app-wide env. Those callbacks only read the request,
 * so widening here is safe and keeps every handler downstream free of casts.
 */
const asAppContext = (c: unknown): AppContext => c as AppContext

/** What the session middleware leaves on the context: the null cases are gone. */
export type AuthedEnv = { Variables: { user: SessionUser; companyId: string; role: Role } }

// A media type entry carries either a schema or a $ref; only the first one can be validated.
const hasSchema = (media: object): media is { schema: ZodType } => 'schema' in media

const schemaOf = (media: object | undefined): ZodType | undefined =>
  media !== undefined && hasSchema(media) ? media.schema : undefined

const parsePart = (schema: ZodType, value: unknown, prefix: string): FieldError[] => {
  const result = schema.safeParse(value)
  return result.success ? [] : zodIssuesToFieldErrors(result.error.issues, prefix)
}

// Repeated query params arrive as arrays, the same shape hono's own validator hands to zod.
const queryValues = (c: AppContext): Record<string, string | string[]> =>
  Object.fromEntries(
    Object.entries(c.req.queries()).map(([key, values]) => [
      key,
      values.length === 1 ? (values[0] ?? '') : values,
    ]),
  )

const readJsonBody = async (c: AppContext): Promise<unknown> => {
  try {
    return await c.req.json()
  } catch {
    throw badRequest('invalid_json', 'Request body is not valid JSON')
  }
}

/**
 * Runs the whole request validation before any auth or record loading, so a caller learns what
 * is wrong with its input first. Throws one 422 listing every field that failed.
 */
export const validateRequest =
  (request: RouteConfig['request']): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (!request) {
      await next()
      return
    }

    const fieldErrors: FieldError[] = []

    if (request.params) fieldErrors.push(...parsePart(request.params, c.req.param(), 'params'))
    if (request.query) fieldErrors.push(...parsePart(request.query, queryValues(c), 'query'))

    const bodySchema = schemaOf(request.body?.content?.['application/json'])
    if (bodySchema) fieldErrors.push(...parsePart(bodySchema, await readJsonBody(c), 'body'))

    if (fieldErrors.length > 0) {
      throw unprocessable('validation_error', 'Request validation failed', fieldErrors)
    }

    await next()
  }

export const createRequireSession =
  (resolveSession: ResolveSession): MiddlewareHandler<AuthedEnv> =>
  async (c, next) => {
    const session = await resolveSession(asAppContext(c))

    if (session === null) throw unauthorized('unauthenticated')
    if (session.companyId === null || session.role === null) {
      throw forbidden('no_active_company')
    }

    c.set('user', session.user)
    c.set('companyId', session.companyId)
    c.set('role', session.role)
    await next()
  }

export const requireRole =
  (...roles: Role[]): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const role = c.var.role
    if (role === null || !roles.includes(role)) throw forbidden('forbidden')
    await next()
  }

/** Loads the route's target record and puts it on the context; missing means 404. */
export const load =
  <K extends string, T>(
    key: K,
    loader: (c: AppContext) => Promise<T | null | undefined> | T | null | undefined,
  ): MiddlewareHandler<{ Variables: { [P in K]: T } }> =>
  async (c, next) => {
    const record = await loader(asAppContext(c))
    if (record === null || record === undefined) throw notFound('not_found')
    c.set(key, record)
    await next()
  }

/** Business eligibility: throws 409/422, then continues. Runs after validation and loading. */
export const eligibility =
  <E extends Env = AppEnv>(check: (c: Context<E>) => Promise<void> | void): MiddlewareHandler<E> =>
  async (c, next) => {
    await check(c)
    await next()
  }
