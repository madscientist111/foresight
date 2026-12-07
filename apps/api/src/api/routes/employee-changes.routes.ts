import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type {
  CreateEmployeeResponse,
  EmployeeAttributes,
  EmployeePreviewResponse,
  IsoDate,
} from '@foresight/contracts'
import {
  CreateEmployeeBodySchema,
  CreateEmployeeResponseSchema,
  EmployeeParamsSchema,
  EmployeePreviewBodySchema,
  EmployeePreviewResponseSchema,
  OffboardBodySchema,
  OffboardPreviewBodySchema,
  OffboardPreviewResponseSchema,
  OffboardResponseSchema,
  VersionPreviewBodySchema,
  VersionPreviewResponseSchema,
  VersionWriteBodySchema,
  VersionWriteResponseSchema,
} from '@foresight/contracts'
import { listCurrentDefaults } from '../../db/queries/category_defaults.queries.js'
import { departmentQueries } from '../../db/queries/departments.queries.js'
import { employeeVersionQueries } from '../../db/queries/employee_versions.queries.js'
import { employeeQueries } from '../../db/queries/employees.queries.js'
import { groupMembershipQueries } from '../../db/queries/group_memberships.queries.js'
import { overrideQueries } from '../../db/queries/overrides.queries.js'
import { listCurrentRuleVersionsWithNames } from '../../db/queries/rule_versions.queries.js'
import { workLocationQueries } from '../../db/queries/work_locations.queries.js'
import type { Employee } from '../../db/schema/index.js'
import { createEmployeeReadService } from '../../define/employee-read.service.js'
import {
  createEmployeeWriteService,
  type AttributeReferences,
} from '../../define/employee-write.service.js'
import { defineBase, type DefineRouteDeps } from '../../define/wiring.js'
import { hrOnly } from '../access.js'
import type { AppEnv } from '../context.js'
import {
  createPipeline,
  jsonBody,
  jsonResponse,
  problemResponses,
  validBody,
  type CheckArgs,
  type LoadArgs,
} from '../route-kit.js'

/** A hire or a hire preview: the attributes the new version pins, and the day it starts. */
type HireBody = { attributes: EmployeeAttributes; validFrom: IsoDate }

/** The part of a body whose ids have to exist in the caller's company. */
type CheckedBody = { attributes: AttributeReferences; validFrom: IsoDate }

/**
 * Employee writes: what a new hire would get, the hire itself, a version changed or corrected, and
 * offboarding. Previews answer what the change would do plus the fingerprint the matching write has
 * to send back; every write lands its rows, one audit event and its recompute jobs together.
 */
export const createEmployeeChangeRoutes = (deps: DefineRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const base = defineBase(deps)
  const pipeline = createPipeline(deps.resolveSession)

  const employeeReadService = createEmployeeReadService({
    db: base.db,
    clock: base.clock,
    employeeQueries,
    employeeVersionQueries,
  })
  const employeeWriteService = createEmployeeWriteService({
    db: base.db,
    clock: base.clock,
    derive: base.derive,
    recordChange: base.recordChange,
    employeeQueries,
    employeeVersionQueries,
    membershipQueries: groupMembershipQueries,
    overrideQueries,
    ruleVersionQueries: { listCurrentRuleVersionsWithNames },
    categoryDefaultQueries: { listCurrentDefaults },
    departmentQueries,
    workLocationQueries,
  })

  // The target employee always comes from the pipeline: a missing or foreign id is a 404 before any
  // check runs, so a write can only ever touch the caller's own company.
  const loadEmployee = {
    key: 'employee',
    by: ({ companyId, id }: LoadArgs) => employeeReadService.getEmployee(companyId, id),
  } as const

  // The ids a body names must exist in the caller's company, and nobody may manage themselves.
  const checkReferences = async (
    companyId: string,
    body: CheckedBody,
    employeeId: string | null,
  ): Promise<void> => {
    await employeeWriteService.assertKnownReferences(companyId, body.attributes)

    const { managerId } = body.attributes
    if (typeof managerId === 'string') {
      await employeeWriteService.assertNoManagerCycle({
        companyId,
        employeeId,
        managerId,
        date: body.validFrom,
      })
    }
  }

  const checkHire = (companyId: string, body: HireBody): Promise<void> =>
    checkReferences(companyId, body, null)

  const previewHireCheck = async ({ c, companyId }: CheckArgs<never>): Promise<void> => {
    await checkHire(companyId, await validBody(c, EmployeePreviewBodySchema))
  }

  const createHireCheck = async ({ c, companyId }: CheckArgs<never>): Promise<void> => {
    await checkHire(companyId, await validBody(c, CreateEmployeeBodySchema))
  }

  const previewVersionCheck = async ({
    c,
    companyId,
    record,
  }: CheckArgs<Employee>): Promise<void> => {
    await checkReferences(companyId, await validBody(c, VersionPreviewBodySchema), record.id)
  }

  const writeVersionCheck = async ({
    c,
    companyId,
    record,
  }: CheckArgs<Employee>): Promise<void> => {
    await checkReferences(companyId, await validBody(c, VersionWriteBodySchema), record.id)
  }

  // The offboarding preview already knows whether a version covers the last day.
  const offboardCheck = async ({ c, companyId, record }: CheckArgs<Employee>): Promise<void> => {
    const body = await validBody(c, OffboardPreviewBodySchema)
    await employeeWriteService.assertOffboardable(companyId, record.id, body.lastDay)
  }

  const offboardWriteCheck = async ({
    c,
    companyId,
    record,
  }: CheckArgs<Employee>): Promise<void> => {
    const body = await validBody(c, OffboardBodySchema)
    await employeeWriteService.assertOffboardable(companyId, record.id, body.lastDay)
  }

  const previewHireRequest = {
    body: jsonBody(EmployeePreviewBodySchema),
  } satisfies RouteConfig['request']

  const previewHireRoute = createRoute({
    method: 'post',
    path: '/api/employees/preview',
    tags: ['employees'],
    summary: 'What a new hire would get on their first day',
    request: previewHireRequest,
    middleware: pipeline({
      request: previewHireRequest,
      role: hrOnly,
      eligibility: [previewHireCheck],
    }),
    responses: {
      200: jsonResponse(
        'The decisions the hire would hold, plus the fingerprint to save with',
        EmployeePreviewResponseSchema,
      ),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(previewHireRoute, async (c) => {
    const preview: EmployeePreviewResponse = await employeeWriteService.previewHire({
      companyId: c.var.companyId,
      body: c.req.valid('json'),
    })
    return c.json(preview, 200)
  })

  const createEmployeeRequest = {
    body: jsonBody(CreateEmployeeBodySchema),
  } satisfies RouteConfig['request']

  const createEmployeeRoute = createRoute({
    method: 'post',
    path: '/api/employees',
    tags: ['employees'],
    summary: 'Hire somebody from a date',
    request: createEmployeeRequest,
    middleware: pipeline({
      request: createEmployeeRequest,
      role: hrOnly,
      eligibility: [createHireCheck],
    }),
    responses: {
      201: jsonResponse(
        'The employee, the version that was stored and its recompute job',
        CreateEmployeeResponseSchema,
      ),
      ...problemResponses(401, 403, 409, 422),
    },
  })

  app.openapi(createEmployeeRoute, async (c) => {
    const created: CreateEmployeeResponse = await employeeWriteService.createEmployee({
      companyId: c.var.companyId,
      actor: c.var.user,
      body: c.req.valid('json'),
    })
    return c.json(created, 201)
  })

  const versionPreviewRequest = {
    params: EmployeeParamsSchema,
    body: jsonBody(VersionPreviewBodySchema),
  } satisfies RouteConfig['request']

  const versionPreviewRoute = createRoute({
    method: 'post',
    path: '/api/employees/{id}/versions/preview',
    tags: ['employees'],
    summary: 'What a version change or correction would do to this employee',
    request: versionPreviewRequest,
    middleware: pipeline({
      request: versionPreviewRequest,
      role: hrOnly,
      load: loadEmployee,
      eligibility: [previewVersionCheck],
    }),
    responses: {
      200: jsonResponse(
        'The categories whose policies change, plus the fingerprint to save with',
        VersionPreviewResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(versionPreviewRoute, async (c) => {
    const preview = await employeeWriteService.previewVersion({
      companyId: c.var.companyId,
      employee: c.var.employee,
      body: c.req.valid('json'),
    })
    return c.json(preview, 200)
  })

  const versionWriteRequest = {
    params: EmployeeParamsSchema,
    body: jsonBody(VersionWriteBodySchema),
  } satisfies RouteConfig['request']

  const versionWriteRoute = createRoute({
    method: 'post',
    path: '/api/employees/{id}/versions',
    tags: ['employees'],
    summary: 'Write a version change or correction for this employee',
    request: versionWriteRequest,
    middleware: pipeline({
      request: versionWriteRequest,
      role: hrOnly,
      load: loadEmployee,
      eligibility: [writeVersionCheck],
    }),
    responses: {
      201: jsonResponse(
        'The version that was stored and its recompute job',
        VersionWriteResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(versionWriteRoute, async (c) => {
    const written = await employeeWriteService.writeVersion({
      companyId: c.var.companyId,
      actor: c.var.user,
      employee: c.var.employee,
      body: c.req.valid('json'),
    })
    return c.json(written, 201)
  })

  const offboardPreviewRequest = {
    params: EmployeeParamsSchema,
    body: jsonBody(OffboardPreviewBodySchema),
  } satisfies RouteConfig['request']

  const offboardPreviewRoute = createRoute({
    method: 'post',
    path: '/api/employees/{id}/offboard/preview',
    tags: ['employees'],
    summary: 'What ending this employee after their last day would do',
    request: offboardPreviewRequest,
    middleware: pipeline({
      request: offboardPreviewRequest,
      role: hrOnly,
      load: loadEmployee,
      eligibility: [offboardCheck],
    }),
    responses: {
      200: jsonResponse(
        'The categories whose policies change, plus the fingerprint to save with',
        OffboardPreviewResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(offboardPreviewRoute, async (c) => {
    const preview = await employeeWriteService.previewOffboard({
      companyId: c.var.companyId,
      employee: c.var.employee,
      body: c.req.valid('json'),
    })
    return c.json(preview, 200)
  })

  const offboardRequest = {
    params: EmployeeParamsSchema,
    body: jsonBody(OffboardBodySchema),
  } satisfies RouteConfig['request']

  const offboardRoute = createRoute({
    method: 'post',
    path: '/api/employees/{id}/offboard',
    tags: ['employees'],
    summary: 'End this employee after their last day',
    request: offboardRequest,
    middleware: pipeline({
      request: offboardRequest,
      role: hrOnly,
      load: loadEmployee,
      eligibility: [offboardWriteCheck],
    }),
    responses: {
      200: jsonResponse(
        'The recompute job for the employee and their manager',
        OffboardResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(offboardRoute, async (c) => {
    const offboarded = await employeeWriteService.offboard({
      companyId: c.var.companyId,
      actor: c.var.user,
      employee: c.var.employee,
      body: c.req.valid('json'),
    })
    return c.json(offboarded, 200)
  })

  return app
}
