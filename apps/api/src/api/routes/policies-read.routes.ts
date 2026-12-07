import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type {
  AssignmentHistory,
  ExplainResponse,
  PoliciesOnDate,
  PolicyHolderPage,
  ResolveResponse,
} from '@foresight/contracts'
import {
  AssignmentHistoryQuerySchema,
  AssignmentHistorySchema,
  DateQuerySchema,
  EmployeeCategoryParamsSchema,
  ExplainResponseSchema,
  IdParamsSchema,
  PoliciesOnDateSchema,
  PolicyHoldersQuerySchema,
  PolicyHolderPageSchema,
  ResolveRequestSchema,
  ResolveResponseSchema,
} from '@foresight/contracts'
import type { Employee } from '../../db/schema/index.js'
import { createReadServices, type ReadRouteDeps } from '../../read/wiring.js'
import { anyMember, hrOnly } from '../access.js'
import type { AppEnv } from '../context.js'
import { notFound, unprocessable } from '../errors.js'
import {
  actorOf,
  companyIdOf,
  createPipeline,
  jsonBody,
  jsonResponse,
  problemResponses,
  validBody,
  type CheckArgs,
  type LoadArgs,
} from '../route-kit.js'

/**
 * Policy reads for HR and the caller's own policies: what is in force for an employee on a date,
 * why one category resolved the way it did, the stored history behind it, a page over several
 * employees, and who holds a policy. Nothing here writes.
 */
export const createPoliciesReadRoutes = (deps: ReadRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const pipeline = createPipeline(deps.resolveSession)
  const { policiesRead } = createReadServices(deps)

  // The caller's own employee row; an employee can never name someone else.
  const ownEmployeeOrThrow = async (companyId: string, userId: string): Promise<Employee> => {
    const employee = await policiesRead.findOwnEmployee(companyId, userId)
    if (employee === undefined) {
      throw notFound('no_employee_record', 'You have no employee record in this company')
    }
    return employee
  }

  const loadEmployee = {
    key: 'employee',
    by: ({ companyId, id }: LoadArgs) => policiesRead.getEmployee(companyId, id),
  } as const

  const listPoliciesRequest = {
    params: IdParamsSchema,
    query: DateQuerySchema,
  } satisfies RouteConfig['request']

  const listPoliciesRoute = createRoute({
    method: 'get',
    path: '/api/employees/{id}/policies',
    tags: ['policies'],
    summary: 'The policies in force for one employee on a date',
    request: listPoliciesRequest,
    middleware: pipeline({
      request: listPoliciesRequest,
      role: hrOnly,
      load: loadEmployee,
    }),
    responses: {
      200: jsonResponse(
        'Every company category and the policies that apply to the employee on that date',
        PoliciesOnDateSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(listPoliciesRoute, async (c) => {
    const query = c.req.valid('query')
    const body: PoliciesOnDate = await policiesRead.policiesOn(
      companyIdOf(c),
      c.var.employee.id,
      query.date,
    )
    return c.json(body, 200)
  })

  const explainRequest = {
    params: EmployeeCategoryParamsSchema,
    query: DateQuerySchema,
  } satisfies RouteConfig['request']

  const requireCategory = async ({ c, companyId }: CheckArgs<Employee>): Promise<void> => {
    const categoryId = c.req.param('categoryId')
    if (categoryId === undefined) throw notFound('not_found', 'No such category')
    const category = await policiesRead.getCategory(companyId, categoryId)
    if (category === undefined) throw notFound('not_found', 'No such category')
  }

  const requireEmployedOnDate = async ({
    c,
    companyId,
    record,
  }: CheckArgs<Employee>): Promise<void> => {
    const employed = await policiesRead.isEmployedOn(companyId, record.id, c.req.query('date'))
    if (!employed) throw unprocessable('not_employed', 'Not employed on that date')
  }

  const explainRoute = createRoute({
    method: 'get',
    path: '/api/employees/{id}/policies/{categoryId}/explain',
    tags: ['policies'],
    summary: 'Why one category resolved the way it did on a date',
    request: explainRequest,
    middleware: pipeline({
      request: explainRequest,
      role: hrOnly,
      load: loadEmployee,
      eligibility: [requireCategory, requireEmployedOnDate],
    }),
    responses: {
      200: jsonResponse(
        'The category view, every rule version named in its reason and every policy name',
        ExplainResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(explainRoute, async (c) => {
    const query = c.req.valid('query')
    const body: ExplainResponse = await policiesRead.explain(
      companyIdOf(c),
      c.var.employee.id,
      c.req.param('categoryId'),
      query.date,
    )
    return c.json(body, 200)
  })

  const historyRequest = {
    params: IdParamsSchema,
    query: AssignmentHistoryQuerySchema,
  } satisfies RouteConfig['request']

  const requireKnownHistoryCategory = async ({
    c,
    companyId,
  }: CheckArgs<Employee>): Promise<void> => {
    const categoryId = c.req.query('categoryId')
    if (categoryId === undefined) return
    const missing = await policiesRead.missingCategoryIds(companyId, [categoryId])
    if (missing.length > 0) {
      throw unprocessable('unknown_reference', 'Unknown category', [
        { path: 'query.categoryId', message: 'no category with that id in this company' },
      ])
    }
  }

  const historyRoute = createRoute({
    method: 'get',
    path: '/api/employees/{id}/assignment-history',
    tags: ['policies'],
    summary: 'Every stored assignment of an employee and the changes behind it, newest first',
    request: historyRequest,
    middleware: pipeline({
      request: historyRequest,
      role: hrOnly,
      load: loadEmployee,
      eligibility: [requireKnownHistoryCategory],
    }),
    responses: {
      200: jsonResponse(
        'The assignments and the change rows of the employee, optionally one category',
        AssignmentHistorySchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(historyRoute, async (c) => {
    const query = c.req.valid('query')
    const body: AssignmentHistory = await policiesRead.history(
      companyIdOf(c),
      c.var.employee.id,
      query.categoryId,
    )
    return c.json(body, 200)
  })

  const resolveRequest = {
    query: z.strictObject({}),
    body: jsonBody(ResolveRequestSchema),
  } satisfies RouteConfig['request']

  const requireKnownIds = async ({ c, companyId }: CheckArgs<never>): Promise<void> => {
    const body = await validBody(c, ResolveRequestSchema)
    if (body.employeeIds !== undefined) {
      const missing = await policiesRead.missingEmployeeIds(companyId, body.employeeIds)
      if (missing.length > 0) {
        throw unprocessable('unknown_reference', 'Unknown employee', [
          { path: 'body.employeeIds', message: `unknown ids: ${missing.join(', ')}` },
        ])
      }
    }
    if (body.categoryIds !== undefined) {
      const missing = await policiesRead.missingCategoryIds(companyId, body.categoryIds)
      if (missing.length > 0) {
        throw unprocessable('unknown_reference', 'Unknown category', [
          { path: 'body.categoryIds', message: `unknown ids: ${missing.join(', ')}` },
        ])
      }
    }
  }

  const resolveBatchRoute = createRoute({
    method: 'post',
    path: '/api/resolve',
    tags: ['policies'],
    summary: 'One page of employees with the policies in force on a date',
    request: resolveRequest,
    middleware: pipeline({
      request: resolveRequest,
      role: hrOnly,
      eligibility: [requireKnownIds],
    }),
    responses: {
      200: jsonResponse(
        'One page of employees, each with the policies in force on the date',
        ResolveResponseSchema,
      ),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(resolveBatchRoute, async (c) => {
    const body: ResolveResponse = await policiesRead.resolvePage(
      companyIdOf(c),
      c.req.valid('json'),
    )
    return c.json(body, 200)
  })

  const mePoliciesRequest = { query: DateQuerySchema } satisfies RouteConfig['request']

  const requireOwnEmployee = async ({ companyId, actor }: CheckArgs<never>): Promise<void> => {
    await ownEmployeeOrThrow(companyId, actor.id)
  }

  const mePoliciesRoute = createRoute({
    method: 'get',
    path: '/api/me/policies',
    tags: ['me'],
    summary: 'The policies in force for the caller on a date',
    request: mePoliciesRequest,
    middleware: pipeline({
      request: mePoliciesRequest,
      role: anyMember,
      eligibility: [requireOwnEmployee],
    }),
    responses: {
      200: jsonResponse(
        'Every company category and the policies that apply to the caller on that date',
        PoliciesOnDateSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(mePoliciesRoute, async (c) => {
    const query = c.req.valid('query')
    const companyId = companyIdOf(c)
    const employee = await ownEmployeeOrThrow(companyId, actorOf(c).id)
    const body: PoliciesOnDate = await policiesRead.policiesOn(companyId, employee.id, query.date)
    return c.json(body, 200)
  })

  const holdersRequest = {
    params: IdParamsSchema,
    query: PolicyHoldersQuerySchema,
  } satisfies RouteConfig['request']

  const holdersRoute = createRoute({
    method: 'get',
    path: '/api/policies/{id}/assignments',
    tags: ['policies'],
    summary: 'The employees holding a policy on a date',
    request: holdersRequest,
    middleware: pipeline({
      request: holdersRequest,
      role: hrOnly,
      load: {
        key: 'policy',
        by: ({ companyId, id }: LoadArgs) => policiesRead.getPolicy(companyId, id),
      },
    }),
    responses: {
      200: jsonResponse(
        'One page of employees with that policy in force on the date',
        PolicyHolderPageSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(holdersRoute, async (c) => {
    const query = c.req.valid('query')
    const body: PolicyHolderPage = await policiesRead.holders(
      companyIdOf(c),
      c.var.policy.id,
      query,
    )
    return c.json(body, 200)
  })

  return app
}
