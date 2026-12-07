import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import {
  CategoryDefaultListSchema,
  CreateCategoryDefaultBodySchema,
  CreateCategoryDefaultResponseSchema,
  IdParamsSchema,
} from '@foresight/contracts'
import { categoryQueries } from '../../db/queries/categories.queries.js'
import {
  insertCategoryDefault,
  listCurrentDefaultsForCategory,
  supersedeCategoryDefaults,
} from '../../db/queries/category_defaults.queries.js'
import { policyQueries } from '../../db/queries/policies.queries.js'
import type { Category } from '../../db/schema/index.js'
import { createCategoryDefaultService } from '../../define/category-default.service.js'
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
  type LoadArgs,
} from '../route-kit.js'

/** A `many` category hands out several policies, so it has nothing to fall back to. */
const requireOneCategory = ({ record }: CheckArgs<Category>): void => {
  if (record.cardinality === 'many') {
    throw unprocessable(
      'default_on_many_category',
      'a default is only allowed in a category that holds one policy',
    )
  }
}

/**
 * Category defaults: the policy a `one` category falls back to when no rule gives one. Setting a
 * new range splices it over the current defaults ("the default changes from 1 Mar") and queues a
 * `cat:` recompute for the category.
 */
export const createCategoryDefaultRoutes = (deps: DefineRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const base = defineBase(deps)
  const pipeline = createPipeline(deps.resolveSession)
  const categoryDefaultService = createCategoryDefaultService({
    db: base.db,
    clock: base.clock,
    recordChange: base.recordChange,
    getCategoryById: categoryQueries.getCategoryById,
    getPolicyById: policyQueries.getPolicyById,
    insertCategoryDefault,
    listCurrentDefaultsForCategory,
    supersedeCategoryDefaults,
  })

  /** The fallback has to be a live policy of this very category, or it would give away someone else's. */
  const requirePolicyInCategory = async ({
    c,
    companyId,
    record,
  }: CheckArgs<Category>): Promise<void> => {
    const body = await validBody(c, CreateCategoryDefaultBodySchema)
    const policy = await categoryDefaultService.getPolicy(companyId, body.policyId)

    if (policy === undefined || policy.archivedAt !== null || policy.categoryId !== record.id) {
      throw unprocessable(
        'policy_not_in_category',
        'the policy is not a live policy of this category',
        [{ path: 'body.policyId', message: 'no live policy with that id in this category' }],
      )
    }
  }

  const loadCategory = {
    key: 'category',
    by: ({ companyId, id }: LoadArgs) => categoryDefaultService.getCategory(companyId, id),
  } as const

  const createRequest = {
    params: IdParamsSchema,
    query: z.strictObject({}),
    body: jsonBody(CreateCategoryDefaultBodySchema),
  } satisfies RouteConfig['request']

  const createDefaultRoute = createRoute({
    method: 'post',
    path: '/api/categories/{id}/defaults',
    tags: ['categories'],
    summary: 'Set the fallback policy of a category from a date',
    request: createRequest,
    middleware: pipeline({
      request: createRequest,
      role: hrOnly,
      load: loadCategory,
      eligibility: [requireOneCategory, requirePolicyInCategory],
    }),
    responses: {
      201: jsonResponse(
        'The new default row and its recompute job',
        CreateCategoryDefaultResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(createDefaultRoute, async (c) => {
    const body = await validBody(c, CreateCategoryDefaultBodySchema)
    const created = await categoryDefaultService.setDefault({
      companyId: companyIdOf(c),
      actor: actorOf(c),
      category: c.var.category,
      body,
    })
    return c.json(created, 201)
  })

  const listRequest = {
    params: IdParamsSchema,
    query: z.strictObject({}),
  } satisfies RouteConfig['request']

  const listRoute = createRoute({
    method: 'get',
    path: '/api/categories/{id}/defaults',
    tags: ['categories'],
    summary: 'The current defaults of a category, by start date',
    request: listRequest,
    middleware: pipeline({
      request: listRequest,
      role: hrOnly,
      load: loadCategory,
    }),
    responses: {
      200: jsonResponse('The current default rows of the category', CategoryDefaultListSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(listRoute, async (c) => {
    const list = await categoryDefaultService.listDefaults({
      companyId: companyIdOf(c),
      categoryId: c.var.category.id,
    })
    return c.json(list, 200)
  })

  return app
}
