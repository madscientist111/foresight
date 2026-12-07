import type { RouteConfig } from '@hono/zod-openapi'
import type { Context, Env, MiddlewareHandler, Next } from 'hono'
import type { z, ZodType } from 'zod'
import { ProblemDetailsSchema } from '@foresight/contracts'
import type { AppContext, AppEnv, ResolveSession, SessionUser } from './context.js'
import {
  forbidden,
  notFound,
  unauthorized,
  unprocessable,
  zodIssuesToFieldErrors,
} from './errors.js'
import { createRequireSession, validateRequest, type AuthedEnv } from './pipeline.js'

/**
 * Request plumbing shared by every route: the Problem Details entries for `createRoute`
 * responses, request/response helpers, and the request pipeline as ONE middleware.
 *
 * One middleware is the point. zod-openapi derives a handler's env from `route.middleware`; with
 * an array it merges the envs of every entry, and with a single `MiddlewareHandler<E>` it uses
 * `E` as is. Returning one handler whose env names the record the route loads (`PipelineEnv`)
 * therefore keeps `c.var.<key>` typed without a tuple type per route file - and without the `as`
 * casts those tuple types were paying for. Hono's `Context` is invariant in its variables and a
 * stage can only be handed its own env, so the few widenings this needs live here, once.
 */

export type ProblemStatus = 400 | 401 | 403 | 404 | 409 | 422

export type ProblemResponse = {
  description: string
  content: { 'application/problem+json': { schema: typeof ProblemDetailsSchema } }
}

export type JsonRequestConfig<S extends ZodType> = {
  required: true
  content: { 'application/json': { schema: S } }
}

export type JsonResponseConfig<S extends ZodType> = {
  description: string
  content: { 'application/json': { schema: S } }
}

// What each failure means when the route does not need to say anything more specific.
const PROBLEM_DESCRIPTIONS: Record<ProblemStatus, string> = {
  400: 'Malformed request body',
  401: 'Not signed in',
  403: 'Not allowed for this role / no active company',
  404: 'Not found in your company',
  409: 'Conflicts with the current state',
  422: 'Request validation or a business rule failed',
}

/**
 * Spread into `responses`: `...problemResponses(401, 403, 404, 422)`. Every failure a route can
 * answer with is documented that way, so the document never drifts from the pipeline order.
 */
export const problemResponses = <S extends ProblemStatus>(
  ...statuses: S[]
): Record<S, ProblemResponse> =>
  // Object.fromEntries can only describe its result as an index signature; the keys are exactly
  // the statuses asked for, so narrowing the result back to them is sound.
  Object.fromEntries(
    statuses.map(
      (status) =>
        [
          status,
          {
            description: PROBLEM_DESCRIPTIONS[status],
            content: { 'application/problem+json': { schema: ProblemDetailsSchema } },
          },
        ] as const,
    ),
  ) as Record<S, ProblemResponse>

/** A JSON request body for `createRoute`, with the schema kept in the type for `c.req.valid`. */
export const jsonBody = <S extends ZodType>(schema: S): JsonRequestConfig<S> => ({
  required: true,
  content: { 'application/json': { schema } },
})

/** A JSON response for `createRoute`, with the schema kept in the type for the handler's body. */
export const jsonResponse = <S extends ZodType>(
  description: string,
  schema: S,
): JsonResponseConfig<S> => ({ description, content: { 'application/json': { schema } } })

/**
 * The active company id. The session middleware has already refused a session without one, so
 * this only fails for a handler called outside the pipeline; the throw keeps it honest.
 */
export const companyIdOf = (c: { var: { companyId: string | null } }): string => {
  const companyId = c.var.companyId
  if (companyId === null) throw forbidden('no_active_company')
  return companyId
}

/** The signed-in user, for the same reason as `companyIdOf`. */
export const actorOf = (c: { var: { user: SessionUser | null } }): SessionUser => {
  const user = c.var.user
  if (user === null) throw unauthorized('unauthenticated')
  return user
}

/** What a route's loader is given: the request context, its company and the `{id}` path param. */
export type LoadArgs = { c: AppContext; companyId: string; id: string }

/** What one eligibility check is given: the request, its caller and the record it loaded. */
export type CheckArgs<T> = {
  c: AppContext
  companyId: string
  actor: SessionUser
  record: T
}

/** The env a pipeline handler leaves for the route handler: the session plus the loaded record. */
export type PipelineEnv<K extends string, T> = AuthedEnv & { Variables: { [P in K]: T } }

export type LoadSpec<K extends string, T> = {
  key: K
  by: (args: LoadArgs) => Promise<T | null | undefined> | T | null | undefined
}

export type PipelineSpec<K extends string, T> = {
  request?: RouteConfig['request']
  role: MiddlewareHandler<AppEnv>
  load?: LoadSpec<K, T>
  eligibility?: ((args: CheckArgs<T>) => Promise<void> | void)[]
}

/** One pipeline step; it continues the request or throws a typed error for the boundary. */
type Stage = (c: AppContext, next: Next) => Promise<void>

type CheckFn<T> = (args: CheckArgs<T>) => Promise<void> | void

/**
 * A stage typed for a narrower env, called with the context the runner holds. It is the same
 * context object all along - only the variables the stages may read differ - and the narrowing
 * reaches the handler through `PipelineEnv`, so the widening is safe and stays in this file.
 */
const toStage =
  <E extends Env>(handler: MiddlewareHandler<E>): Stage =>
  async (c, next) => {
    // A pipeline stage always continues the request; the response a middleware may return is not
    // part of a stage's contract, so it is dropped here.
    await handler(c as unknown as Context<E>, next)
  }

/** The context a stage was handed, back at the app-wide env the runner works in. */
const asAppContextOf = <E extends Env>(c: Context<E>): AppContext => c as unknown as AppContext

/** Runs the stages the way Hono does: each stage's `next` enters the one after it. */
const composeStages =
  (stages: readonly Stage[]): Stage =>
  async (c, next) => {
    const at = async (index: number): Promise<void> => {
      const stage = stages[index]
      if (stage === undefined) {
        await next()
        return
      }
      await stage(c, () => at(index + 1))
    }
    await at(0)
  }

/** Puts a loaded record on the context under the key the route named. */
const setLoaded = <K extends string, T>(c: AppContext, key: K, value: T): void => {
  // Hono types `set` from the env's variables, which cannot name a generic K; the key is the one
  // the spec names and `PipelineEnv` carries its value type to the handler.
  const lookup: Context<{ Variables: Record<string, unknown> }> = c as unknown as Context<{
    Variables: Record<string, unknown>
  }>
  lookup.set(key, value)
}

/** Runs one eligibility check with what the pipeline knows about the request so far. */
const checkStage =
  <T>(check: CheckFn<T>, record: T): Stage =>
  async (c, next) => {
    await check({ c, companyId: companyIdOf(c), actor: actorOf(c), record })
    await next()
  }

/** Loads the record, refuses a missing one with 404, then runs the eligibility checks on it. */
const loadThenCheck =
  <K extends string, T>(loadSpec: LoadSpec<K, T>, checks: readonly CheckFn<T>[]): Stage =>
  async (c, next) => {
    const companyId = companyIdOf(c)
    const id = c.req.param('id')
    if (id === undefined) throw notFound('not_found')

    const record = await loadSpec.by({ c, companyId, id })
    if (record === null || record === undefined) throw notFound('not_found')

    setLoaded(c, loadSpec.key, record)
    await composeStages(checks.map((check) => checkStage(check, record)))(c, next)
  }

// A route with no `load` types its checks' record as `never`, so nothing can read this; it is
// passed only because every check is called the same way.
const NO_RECORD: never = undefined as never

/**
 * The request pipeline: `validateRequest` -> `requireSession` -> the route's role -> `load` ->
 * each eligibility check, in that order, all inside one middleware. Validation is first so a
 * caller learns what is wrong with its input before it learns it is not signed in, and a route
 * with no `load` simply skips that stage.
 */
export const createPipeline =
  (resolveSession: ResolveSession) =>
  <K extends string = never, T = never>(
    spec: PipelineSpec<K, T>,
  ): MiddlewareHandler<PipelineEnv<K, T>> => {
    const checks = spec.eligibility ?? []
    const loadSpec = spec.load

    const target =
      loadSpec === undefined
        ? composeStages(checks.map((check) => checkStage(check, NO_RECORD)))
        : loadThenCheck(loadSpec, checks)

    const stages: readonly Stage[] = [
      toStage(validateRequest(spec.request)),
      toStage(createRequireSession(resolveSession)),
      toStage(spec.role),
      target,
    ]

    const run = composeStages(stages)

    return (c, next) => run(asAppContextOf(c), next)
  }

/**
 * The request body a route declared, parsed and typed. `validateRequest` has already refused an
 * invalid one, so this normally cannot fail; when it does, it is still a client error and not a
 * 500, and the field errors name the body the same way the pipeline does.
 *
 * It takes just the part of a context it reads, because a handler's context names its own route
 * env and Hono's context is invariant in it - `AppContext` would not accept what a handler has.
 */
export const validBody = async <S extends ZodType>(
  c: { req: { json: () => Promise<unknown> } },
  schema: S,
): Promise<z.infer<S>> => {
  const result = schema.safeParse(await c.req.json())
  if (!result.success) {
    throw unprocessable(
      'validation_error',
      'Request validation failed',
      zodIssuesToFieldErrors(result.error.issues, 'body'),
    )
  }
  return result.data
}
