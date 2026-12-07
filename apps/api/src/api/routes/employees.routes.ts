import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type { EmployeeDetail, EmployeePage, EmployeeVersionList } from '@foresight/contracts'
import {
  EmployeeDetailQuerySchema,
  EmployeeDetailSchema,
  EmployeeListQuerySchema,
  EmployeePageSchema,
  EmployeeParamsSchema,
  EmployeeVersionListSchema,
  EmployeeVersionsQuerySchema,
} from '@foresight/contracts'
import { employeeQueries } from '../../db/queries/employees.queries.js'
import { employeeVersionQueries } from '../../db/queries/employee_versions.queries.js'
import { createEmployeeReadService } from '../../define/employee-read.service.js'
import type { DefineRouteDeps } from '../../define/wiring.js'
import { hrOnly } from '../access.js'
import type { AppEnv } from '../context.js'
import { companyIdOf, createPipeline, jsonResponse, problemResponses } from '../route-kit.js'

/** Employee reads for HR: the list, one employee as of a date and instant, and their versions. */
export const createEmployeeRoutes = (deps: DefineRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const pipeline = createPipeline(deps.resolveSession)
  const employeeReadService = createEmployeeReadService({
    db: deps.db,
    clock: deps.clock,
    employeeQueries,
    employeeVersionQueries,
  })

  const listRequest = { query: EmployeeListQuerySchema } satisfies RouteConfig['request']

  const listRoute = createRoute({
    method: 'get',
    path: '/api/employees',
    tags: ['employees'],
    summary: 'Employees of the active company on a date, with the version in force',
    request: listRequest,
    middleware: pipeline({ request: listRequest, role: hrOnly }),
    responses: {
      200: jsonResponse(
        'One page of employees, each with its version on that date',
        EmployeePageSchema,
      ),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(listRoute, async (c) => {
    const query = c.req.valid('query')
    const body: EmployeePage = await employeeReadService.listEmployees(companyIdOf(c), query)
    return c.json(body, 200)
  })

  const detailRequest = {
    params: EmployeeParamsSchema,
    query: EmployeeDetailQuerySchema,
  } satisfies RouteConfig['request']

  const detailRoute = createRoute({
    method: 'get',
    path: '/api/employees/{id}',
    tags: ['employees'],
    summary: 'One employee of the active company, as of a date and, optionally, an instant',
    request: detailRequest,
    middleware: pipeline({
      request: detailRequest,
      role: hrOnly,
      load: {
        key: 'employee',
        by: ({ companyId, id }) => employeeReadService.getEmployee(companyId, id),
      },
    }),
    responses: {
      200: jsonResponse('The employee, its status and the version in force', EmployeeDetailSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(detailRoute, async (c) => {
    const query = c.req.valid('query')
    const body: EmployeeDetail = await employeeReadService.getEmployeeDetail(
      companyIdOf(c),
      c.var.employee,
      query,
    )
    return c.json(body, 200)
  })

  const versionsRequest = {
    params: EmployeeParamsSchema,
    query: EmployeeVersionsQuerySchema,
  } satisfies RouteConfig['request']

  const versionsRoute = createRoute({
    method: 'get',
    path: '/api/employees/{id}/versions',
    tags: ['employees'],
    summary: 'Every version of one employee, oldest first',
    request: versionsRequest,
    middleware: pipeline({
      request: versionsRequest,
      role: hrOnly,
      load: {
        key: 'employee',
        by: ({ companyId, id }) => employeeReadService.getEmployee(companyId, id),
      },
    }),
    responses: {
      200: jsonResponse(
        'The current versions, or every version including replaced ones',
        EmployeeVersionListSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(versionsRoute, async (c) => {
    const employee = c.var.employee
    const query = c.req.valid('query')
    const body: EmployeeVersionList = await employeeReadService.listVersions(
      companyIdOf(c),
      employee.id,
      query,
    )
    return c.json(body, 200)
  })

  return app
}
