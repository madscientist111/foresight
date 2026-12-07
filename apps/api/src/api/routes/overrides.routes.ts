import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import {
  CreateOverrideBodySchema,
  CreateOverrideResponseSchema,
  EmployeeOverridesQuerySchema,
  IdParamsSchema,
  OverrideListSchema,
  PatchOverrideBodySchema,
  PatchOverrideResponseSchema,
} from '@foresight/contracts'
import { categoryQueries } from '../../db/queries/categories.queries.js'
import { employeeQueries } from '../../db/queries/employees.queries.js'
import {
  getCurrentOverrideById,
  insertOverride,
  listCurrentOverridesForEmployee,
  supersedeOverrides,
} from '../../db/queries/overrides.queries.js'
import { policyQueries } from '../../db/queries/policies.queries.js'
import type { Override } from '../../db/schema/index.js'
import { createOverrideService } from '../../define/override.service.js'
import { defineBase, type DefineRouteDeps } from '../../define/wiring.js'
import { hrOnly } from '../access.js'
import type { AppEnv } from '../context.js'
import { unprocessable } from '../errors.js'
import {
  actorOf,
  companyIdOf,
  createPipeline,
  jsonBody,
  jsonResponse,
  problemResponses,
  validBody,
  type CheckArgs,
} from '../route-kit.js'

/** A range that ends before it starts covers no day at all; the override would never apply. */
const requireValidEnd = async ({ c, record }: CheckArgs<Override>): Promise<void> => {
  const body = await validBody(c, PatchOverrideBodySchema)
  if (body.validTo !== null && body.validTo <= record.validFrom) {
    throw unprocessable('invalid_range', 'validTo must be after validFrom', [
      { path: 'body.validTo', message: 'validTo must be after validFrom' },
    ])
  }
}

/**
 * Overrides: HR's per-person exception to the rules. A pin always gives the policy, a block never
 * does, and the category is copied from the policy on the server. HR only, always inside the
 * caller's company.
 */
export const createOverrideRoutes = (deps: DefineRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const base = defineBase(deps)
  const pipeline = createPipeline(deps.resolveSession)
  const overrideService = createOverrideService({
    db: base.db,
    clock: base.clock,
    recordChange: base.recordChange,
    getEmployeeById: employeeQueries.getEmployeeById,
    getPolicyById: policyQueries.getPolicyById,
    getCategoryById: categoryQueries.getCategoryById,
    insertOverride,
    getCurrentOverrideById,
    supersedeOverrides,
    listCurrentOverridesForEmployee,
  })

  const createRequest = {
    query: z.strictObject({}),
    body: jsonBody(CreateOverrideBodySchema),
  } satisfies RouteConfig['request']

  const createOverrideRoute = createRoute({
    method: 'post',
    path: '/api/overrides',
    tags: ['overrides'],
    summary: 'Pin or block a policy for one employee from a date',
    request: createRequest,
    // The employee and the policy are named in the body, so the pipeline check resolves them and
    // refuses an unknown, archived or blocked reference before the controller runs.
    middleware: pipeline({
      request: createRequest,
      role: hrOnly,
      eligibility: [
        async ({ c, companyId }) => {
          await overrideService.createRefs(companyId, await validBody(c, CreateOverrideBodySchema))
        },
      ],
    }),
    responses: {
      201: jsonResponse(
        'The override that was created and its recompute job',
        CreateOverrideResponseSchema,
      ),
      ...problemResponses(401, 403, 409, 422),
    },
  })

  app.openapi(createOverrideRoute, async (c) => {
    const companyId = companyIdOf(c)
    const body = await validBody(c, CreateOverrideBodySchema)
    const created = await overrideService.createOverride({
      companyId,
      actor: actorOf(c),
      body,
      // The pipeline check read the same three rows; this second read is what the write needs and
      // owns no error the check has not already answered.
      refs: await overrideService.createRefs(companyId, body),
    })
    return c.json(created, 201)
  })

  const patchRequest = {
    params: IdParamsSchema,
    query: z.strictObject({}),
    body: jsonBody(PatchOverrideBodySchema),
  } satisfies RouteConfig['request']

  const patchOverrideRoute = createRoute({
    method: 'patch',
    path: '/api/overrides/{id}',
    tags: ['overrides'],
    summary: 'Move the end of an override',
    request: patchRequest,
    middleware: pipeline({
      request: patchRequest,
      role: hrOnly,
      load: {
        key: 'override',
        by: ({ companyId, id }) => overrideService.getCurrentOverride(companyId, id),
      },
      eligibility: [requireValidEnd],
    }),
    responses: {
      200: jsonResponse(
        'The override after the change; jobId is null when the end did not change',
        PatchOverrideResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(patchOverrideRoute, async (c) => {
    const body = await validBody(c, PatchOverrideBodySchema)
    const changed = await overrideService.patchOverride({
      companyId: companyIdOf(c),
      actor: actorOf(c),
      override: c.var.override,
      body,
    })
    return c.json(changed, 200)
  })

  const listRequest = {
    params: IdParamsSchema,
    query: EmployeeOverridesQuerySchema,
  } satisfies RouteConfig['request']

  const listRoute = createRoute({
    method: 'get',
    path: '/api/employees/{id}/overrides',
    tags: ['overrides'],
    summary: 'The overrides of one employee, by start date',
    request: listRequest,
    middleware: pipeline({
      request: listRequest,
      role: hrOnly,
      load: {
        key: 'employee',
        by: ({ companyId, id }) => overrideService.getEmployee(companyId, id),
      },
    }),
    responses: {
      200: jsonResponse(
        'The overrides still live today, or all current ones when includeEnded=true',
        OverrideListSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(listRoute, async (c) => {
    const list = await overrideService.listOverrides({
      companyId: companyIdOf(c),
      employeeId: c.var.employee.id,
      query: c.req.valid('query'),
    })
    return c.json(list, 200)
  })

  return app
}
