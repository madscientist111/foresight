import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import {
  CategoryListQuerySchema,
  CategoryPageSchema,
  CategorySchema,
  CreateCategorySchema,
  CreateDepartmentSchema,
  CreateGroupSchema,
  CreatePolicySchema,
  CreateWorkLocationSchema,
  DepartmentListQuerySchema,
  DepartmentPageSchema,
  DepartmentSchema,
  GroupListQuerySchema,
  GroupPageSchema,
  GroupSchema,
  IdParamsSchema,
  PolicyListQuerySchema,
  PolicyPageSchema,
  PolicySchema,
  RuleFieldListSchema,
  WorkLocationListQuerySchema,
  WorkLocationPageSchema,
  WorkLocationSchema,
} from '@foresight/contracts'
import { categoryQueries } from '../../db/queries/categories.queries.js'
import { departmentQueries } from '../../db/queries/departments.queries.js'
import { groupQueries } from '../../db/queries/groups.queries.js'
import { policyQueries } from '../../db/queries/policies.queries.js'
import { workLocationQueries } from '../../db/queries/work_locations.queries.js'
import type { Policy as PolicyRow } from '../../db/schema/index.js'
import { createReferenceService } from '../../define/reference.service.js'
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
} from '../route-kit.js'

/** Reference data (departments, work locations, groups, categories, policies, rule fields). */
export const createReferenceRoutes = (deps: DefineRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const pipeline = createPipeline(deps.resolveSession)
  const base = defineBase(deps)
  const referenceService = createReferenceService({
    db: base.db,
    clock: base.clock,
    recordChange: base.recordChange,
    departmentQueries,
    workLocationQueries,
    groupQueries,
    categoryQueries,
    policyQueries,
  })

  // Departments.

  const departmentListRequest = {
    query: DepartmentListQuerySchema,
  } satisfies RouteConfig['request']

  const departmentListRoute = createRoute({
    method: 'get',
    path: '/api/departments',
    tags: ['reference'],
    summary: 'Departments of the active company',
    request: departmentListRequest,
    middleware: pipeline({ request: departmentListRequest, role: hrOnly }),
    responses: {
      200: jsonResponse(
        'One page of departments, archived ones only when asked for',
        DepartmentPageSchema,
      ),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(departmentListRoute, async (c) => {
    const page = await referenceService.listDepartments(c.var.companyId, c.req.valid('query'))
    return c.json(page, 200)
  })

  const createDepartmentRequest = {
    body: jsonBody(CreateDepartmentSchema),
  } satisfies RouteConfig['request']

  const createDepartmentRoute = createRoute({
    method: 'post',
    path: '/api/departments',
    tags: ['reference'],
    summary: 'Add a department',
    request: createDepartmentRequest,
    middleware: pipeline({ request: createDepartmentRequest, role: hrOnly }),
    responses: {
      201: jsonResponse('The department that was added', DepartmentSchema),
      ...problemResponses(401, 403, 409, 422),
    },
  })

  app.openapi(createDepartmentRoute, async (c) => {
    const department = await referenceService.createDepartment({
      companyId: c.var.companyId,
      actor: c.var.user,
      body: c.req.valid('json'),
    })
    return c.json(department, 201)
  })

  const archiveDepartmentRequest = {
    params: IdParamsSchema,
  } satisfies RouteConfig['request']

  const archiveDepartmentRoute = createRoute({
    method: 'post',
    path: '/api/departments/{id}/archive',
    tags: ['reference'],
    summary: 'Archive a department; archiving twice is a no-op',
    request: archiveDepartmentRequest,
    middleware: pipeline({
      request: archiveDepartmentRequest,
      role: hrOnly,
      load: {
        key: 'department',
        by: ({ companyId, id }) => referenceService.getDepartment(companyId, id),
      },
    }),
    responses: {
      200: jsonResponse('The archived department', DepartmentSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(archiveDepartmentRoute, async (c) => {
    const department = await referenceService.archiveDepartment({
      companyId: c.var.companyId,
      actor: c.var.user,
      record: c.var.department,
    })
    return c.json(department, 200)
  })

  // Work locations.

  const workLocationListRequest = {
    query: WorkLocationListQuerySchema,
  } satisfies RouteConfig['request']

  const workLocationListRoute = createRoute({
    method: 'get',
    path: '/api/work-locations',
    tags: ['reference'],
    summary: 'Work locations of the active company',
    request: workLocationListRequest,
    middleware: pipeline({ request: workLocationListRequest, role: hrOnly }),
    responses: {
      200: jsonResponse('One page of work locations', WorkLocationPageSchema),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(workLocationListRoute, async (c) => {
    const page = await referenceService.listWorkLocations(c.var.companyId, c.req.valid('query'))
    return c.json(page, 200)
  })

  const createWorkLocationRequest = {
    body: jsonBody(CreateWorkLocationSchema),
  } satisfies RouteConfig['request']

  const createWorkLocationRoute = createRoute({
    method: 'post',
    path: '/api/work-locations',
    tags: ['reference'],
    summary: 'Add a work location',
    request: createWorkLocationRequest,
    middleware: pipeline({ request: createWorkLocationRequest, role: hrOnly }),
    responses: {
      201: jsonResponse('The work location that was added', WorkLocationSchema),
      ...problemResponses(401, 403, 409, 422),
    },
  })

  app.openapi(createWorkLocationRoute, async (c) => {
    const workLocation = await referenceService.createWorkLocation({
      companyId: c.var.companyId,
      actor: c.var.user,
      body: c.req.valid('json'),
    })
    return c.json(workLocation, 201)
  })

  const archiveWorkLocationRequest = {
    params: IdParamsSchema,
  } satisfies RouteConfig['request']

  const archiveWorkLocationRoute = createRoute({
    method: 'post',
    path: '/api/work-locations/{id}/archive',
    tags: ['reference'],
    summary: 'Archive a work location; archiving twice is a no-op',
    request: archiveWorkLocationRequest,
    middleware: pipeline({
      request: archiveWorkLocationRequest,
      role: hrOnly,
      load: {
        key: 'workLocation',
        by: ({ companyId, id }) => referenceService.getWorkLocation(companyId, id),
      },
    }),
    responses: {
      200: jsonResponse('The archived work location', WorkLocationSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(archiveWorkLocationRoute, async (c) => {
    const workLocation = await referenceService.archiveWorkLocation({
      companyId: c.var.companyId,
      actor: c.var.user,
      record: c.var.workLocation,
    })
    return c.json(workLocation, 200)
  })

  // Groups.

  const groupListRequest = {
    query: GroupListQuerySchema,
  } satisfies RouteConfig['request']

  const groupListRoute = createRoute({
    method: 'get',
    path: '/api/groups',
    tags: ['reference'],
    summary: 'Groups of the active company',
    request: groupListRequest,
    middleware: pipeline({ request: groupListRequest, role: hrOnly }),
    responses: {
      200: jsonResponse('One page of groups', GroupPageSchema),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(groupListRoute, async (c) => {
    const page = await referenceService.listGroups(c.var.companyId, c.req.valid('query'))
    return c.json(page, 200)
  })

  const createGroupRequest = {
    body: jsonBody(CreateGroupSchema),
  } satisfies RouteConfig['request']

  const createGroupRoute = createRoute({
    method: 'post',
    path: '/api/groups',
    tags: ['reference'],
    summary: 'Add a group',
    request: createGroupRequest,
    middleware: pipeline({ request: createGroupRequest, role: hrOnly }),
    responses: {
      201: jsonResponse('The group that was added', GroupSchema),
      ...problemResponses(401, 403, 409, 422),
    },
  })

  app.openapi(createGroupRoute, async (c) => {
    const group = await referenceService.createGroup({
      companyId: c.var.companyId,
      actor: c.var.user,
      body: c.req.valid('json'),
    })
    return c.json(group, 201)
  })

  const archiveGroupRequest = {
    params: IdParamsSchema,
  } satisfies RouteConfig['request']

  const archiveGroupRoute = createRoute({
    method: 'post',
    path: '/api/groups/{id}/archive',
    tags: ['reference'],
    summary: 'Archive a group; archiving twice is a no-op',
    request: archiveGroupRequest,
    middleware: pipeline({
      request: archiveGroupRequest,
      role: hrOnly,
      load: { key: 'group', by: ({ companyId, id }) => referenceService.getGroup(companyId, id) },
    }),
    responses: {
      200: jsonResponse('The archived group', GroupSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(archiveGroupRoute, async (c) => {
    const group = await referenceService.archiveGroup({
      companyId: c.var.companyId,
      actor: c.var.user,
      record: c.var.group,
    })
    return c.json(group, 200)
  })

  // Categories. Cardinality is immutable, so there is no update route.

  const categoryListRequest = {
    query: CategoryListQuerySchema,
  } satisfies RouteConfig['request']

  const categoryListRoute = createRoute({
    method: 'get',
    path: '/api/categories',
    tags: ['reference'],
    summary: 'Policy categories of the active company',
    request: categoryListRequest,
    middleware: pipeline({ request: categoryListRequest, role: hrOnly }),
    responses: {
      200: jsonResponse('One page of categories', CategoryPageSchema),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(categoryListRoute, async (c) => {
    const page = await referenceService.listCategories(c.var.companyId, c.req.valid('query'))
    return c.json(page, 200)
  })

  const createCategoryRequest = {
    body: jsonBody(CreateCategorySchema),
  } satisfies RouteConfig['request']

  const createCategoryRoute = createRoute({
    method: 'post',
    path: '/api/categories',
    tags: ['reference'],
    summary: 'Add a policy category',
    request: createCategoryRequest,
    middleware: pipeline({ request: createCategoryRequest, role: hrOnly }),
    responses: {
      201: jsonResponse('The category that was added', CategorySchema),
      ...problemResponses(401, 403, 409, 422),
    },
  })

  app.openapi(createCategoryRoute, async (c) => {
    const category = await referenceService.createCategory({
      companyId: c.var.companyId,
      actor: c.var.user,
      body: c.req.valid('json'),
    })
    return c.json(category, 201)
  })

  // Policies. A policy may only name a category of the caller's company.

  const policyListRequest = {
    query: PolicyListQuerySchema,
  } satisfies RouteConfig['request']

  const policyListRoute = createRoute({
    method: 'get',
    path: '/api/policies',
    tags: ['reference'],
    summary: 'Policies of the active company, optionally one category',
    request: policyListRequest,
    middleware: pipeline({ request: policyListRequest, role: hrOnly }),
    responses: {
      200: jsonResponse('One page of policies', PolicyPageSchema),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(policyListRoute, async (c) => {
    const page = await referenceService.listPolicies(c.var.companyId, c.req.valid('query'))
    return c.json(page, 200)
  })

  const createPolicyRequest = {
    body: jsonBody(CreatePolicySchema),
  } satisfies RouteConfig['request']

  const knownCategory = async ({ c, companyId }: CheckArgs<never>): Promise<void> => {
    const body = await validBody(c, CreatePolicySchema)
    await referenceService.assertKnownCategory(companyId, body.categoryId)
  }

  const createPolicyRoute = createRoute({
    method: 'post',
    path: '/api/policies',
    tags: ['reference'],
    summary: 'Add a policy to a category of the active company',
    request: createPolicyRequest,
    middleware: pipeline({
      request: createPolicyRequest,
      role: hrOnly,
      eligibility: [knownCategory],
    }),
    responses: {
      201: jsonResponse('The policy that was added', PolicySchema),
      ...problemResponses(401, 403, 409, 422),
    },
  })

  app.openapi(createPolicyRoute, async (c) => {
    const policy = await referenceService.createPolicy({
      companyId: c.var.companyId,
      actor: c.var.user,
      body: c.req.valid('json'),
    })
    return c.json(policy, 201)
  })

  const archivePolicyRequest = {
    params: IdParamsSchema,
  } satisfies RouteConfig['request']

  const notInUse = async ({ companyId, record }: CheckArgs<PolicyRow>): Promise<void> => {
    await referenceService.assertPolicyNotInUse(companyId, record)
  }

  const archivePolicyRoute = createRoute({
    method: 'post',
    path: '/api/policies/{id}/archive',
    tags: ['reference'],
    summary: 'Archive a policy nothing live uses; archiving twice is a no-op',
    request: archivePolicyRequest,
    middleware: pipeline({
      request: archivePolicyRequest,
      role: hrOnly,
      load: {
        key: 'policy',
        by: ({ companyId, id }) => referenceService.getPolicy(companyId, id),
      },
      eligibility: [notInUse],
    }),
    responses: {
      200: jsonResponse('The archived policy', PolicySchema),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(archivePolicyRoute, async (c) => {
    const policy = await referenceService.archivePolicy({
      companyId: c.var.companyId,
      actor: c.var.user,
      record: c.var.policy,
    })
    return c.json(policy, 200)
  })

  // Rule fields: the catalogue the rule builder offers, with the list each id picker must load.

  const ruleFieldsRequest = { query: z.strictObject({}) } satisfies RouteConfig['request']

  const ruleFieldsRoute = createRoute({
    method: 'get',
    path: '/api/rule-fields',
    tags: ['reference'],
    summary: 'The rule fields, their operators, value types, options and lookups',
    request: ruleFieldsRequest,
    middleware: pipeline({ request: ruleFieldsRequest, role: hrOnly }),
    responses: {
      200: jsonResponse('Every field the rule builder offers', RuleFieldListSchema),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(ruleFieldsRoute, (c) => c.json(referenceService.getRuleFields(), 200))

  return app
}
