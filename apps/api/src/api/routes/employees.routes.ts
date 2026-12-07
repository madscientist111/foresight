import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type { MiddlewareHandler } from 'hono'
import type { EmployeeSummary } from '@foresight/contracts'
import {
  EmployeeParamsSchema,
  EmployeeSummarySchema,
  ProblemDetailsSchema,
} from '@foresight/contracts'
import type { Employee } from '../../db/schema/index.js'
import type { EmployeeService } from '../../services/employee.service.js'
import { hrOnly } from '../access.js'
import type { AppContext, AppEnv, ResolveSession } from '../context.js'
import { forbidden, notFound } from '../errors.js'
import { createRequireSession, load, validateRequest, type AuthedEnv } from '../pipeline.js'

export type EmployeeRoutesDeps = {
  resolveSession: ResolveSession
  employeeService: EmployeeService
}

// What `load('employee', …)` leaves on the context; the controller reads only its summary.
type EmployeeEnv = { Variables: { employee: Employee } }

type EmployeeMiddleware = [
  MiddlewareHandler<AppEnv>,
  MiddlewareHandler<AuthedEnv>,
  MiddlewareHandler<AppEnv>,
  MiddlewareHandler<EmployeeEnv>,
]

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: ProblemDetailsSchema } },
})

/** One employee of the caller's own company; HR roles only, since it is the HR view of a person. */
export const createEmployeeRoutes = (deps: EmployeeRoutesDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()

  const employeeRequest = {
    params: EmployeeParamsSchema,
    query: z.strictObject({}),
  } satisfies RouteConfig['request']

  // requireSession runs first and always sets a company for a request that gets this far, and
  // validateRequest has already checked the id; the loader reads the wide context, so it narrows
  // both again instead of casting.
  const employeeLoader = (c: AppContext): Promise<Employee | undefined> => {
    const companyId = c.var.companyId
    const id = c.req.param('id')
    if (companyId === null) throw forbidden('no_active_company')
    if (id === undefined) throw notFound('not_found')
    return deps.employeeService.getEmployee(companyId, id)
  }

  const employeeMiddleware: EmployeeMiddleware = [
    validateRequest(employeeRequest),
    createRequireSession(deps.resolveSession),
    hrOnly,
    load('employee', employeeLoader),
  ]

  const employeeRoute = createRoute({
    method: 'get',
    path: '/api/employees/{id}',
    tags: ['employees'],
    summary: 'One employee of the active company',
    request: employeeRequest,
    middleware: employeeMiddleware,
    responses: {
      200: {
        description: 'The employee, if it belongs to the active company',
        content: { 'application/json': { schema: EmployeeSummarySchema } },
      },
      401: problem('Not signed in'),
      403: problem('Not allowed for this role / no active company'),
      404: problem('No employee with this id in your company'),
      422: problem('Request validation failed'),
    },
  })

  app.openapi(employeeRoute, (c) => {
    const employee = c.var.employee
    const body: EmployeeSummary = {
      id: employee.id,
      fullName: employee.fullName,
      email: employee.email,
    }
    return c.json(body, 200)
  })

  return app
}
