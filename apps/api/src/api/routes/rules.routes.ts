import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import {
  CreateRuleBodySchema,
  EndRuleBodySchema,
  EndRuleResponseSchema,
  IdParamsSchema,
  RuleDetailSchema,
  RuleListQuerySchema,
  RulePageSchema,
  RulePreviewBodySchema,
  RulePreviewResponseSchema,
  RuleVersionListSchema,
  RuleVersionsQuerySchema,
  RuleVersionWriteBodySchema,
  RuleWriteResponseSchema,
  type RuleDraft,
} from '@foresight/contracts'
import { listCategories } from '../../db/queries/categories.queries.js'
import { listDepartmentsPage } from '../../db/queries/departments.queries.js'
import { listCurrentVersionsForEmployees } from '../../db/queries/employee_versions.queries.js'
import { listEmployees } from '../../db/queries/employees.queries.js'
import { listGroupsPage } from '../../db/queries/groups.queries.js'
import { listPoliciesPage } from '../../db/queries/policies.queries.js'
import {
  insertRuleConditionGroup,
  listGroupsForRuleVersions,
} from '../../db/queries/rule_condition_groups.queries.js'
import {
  insertRuleCondition,
  listConditionsForRuleVersions,
} from '../../db/queries/rule_conditions.queries.js'
import {
  insertRuleVersionPolicy,
  listPoliciesForRuleVersions,
} from '../../db/queries/rule_version_policies.queries.js'
import {
  getLatestRuleVersionNumber,
  insertRuleVersion,
  listCurrentRuleVersionsWithNames,
  listCurrentVersionsForRule,
  listCurrentVersionsForRules,
  listLatestVersionNumbers,
  listVersionsForRule,
  supersedeRuleVersions,
} from '../../db/queries/rule_versions.queries.js'
import {
  getRuleById,
  insertRule,
  listRulesPage,
  lockRuleById,
  updateRuleName,
} from '../../db/queries/rules.queries.js'
import { listWorkLocationsPage } from '../../db/queries/work_locations.queries.js'
import type { Rule } from '../../db/schema/index.js'
import { createRuleService } from '../../define/rule.service.js'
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

/** Rules: preview, create, new version, end and reads. HR only, always inside the caller's company. */
export const createRuleRoutes = (deps: DefineRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const base = defineBase(deps)
  const pipeline = createPipeline(deps.resolveSession)
  const ruleService = createRuleService({
    db: base.db,
    clock: base.clock,
    derive: base.derive,
    recordChange: base.recordChange,
    ruleQueries: { insertRule, getRuleById, lockRuleById, updateRuleName, listRulesPage },
    ruleVersionQueries: {
      insertRuleVersion,
      supersedeRuleVersions,
      listCurrentVersionsForRule,
      listCurrentVersionsForRules,
      listCurrentRuleVersionsWithNames,
      listVersionsForRule,
      getLatestRuleVersionNumber,
      listLatestVersionNumbers,
    },
    ruleVersionPolicyQueries: { insertRuleVersionPolicy, listPoliciesForRuleVersions },
    ruleConditionGroupQueries: { insertRuleConditionGroup, listGroupsForRuleVersions },
    ruleConditionQueries: { insertRuleCondition, listConditionsForRuleVersions },
    employeeQueries: { listEmployees },
    employeeVersionQueries: { listCurrentVersionsForEmployees },
    referenceQueries: {
      listDepartmentsPage,
      listWorkLocationsPage,
      listGroupsPage,
      listPoliciesPage,
      listCategories,
    },
  })

  /** A draft the field catalogue or the company's reference data refuses is a 422 with every error. */
  const requireValidDraft = async (companyId: string, draft: RuleDraft): Promise<void> => {
    const problem = await ruleService.draftProblem(companyId, draft)
    if (problem !== null) throw unprocessable(problem.code, problem.detail, problem.errors)
  }

  const requirePreviewRule = async ({ c, companyId }: CheckArgs<never>): Promise<void> => {
    const body = await validBody(c, RulePreviewBodySchema)
    if (body.ruleId === undefined) return
    if ((await ruleService.getRule(companyId, body.ruleId)) === undefined) {
      throw unprocessable('unknown_reference', 'the rule does not exist in this company', [
        { path: 'body.ruleId', message: 'no rule with that id in this company' },
      ])
    }
  }

  const requirePreviewEdit = async ({ c, companyId }: CheckArgs<never>): Promise<void> => {
    const body = await validBody(c, RulePreviewBodySchema)
    if (!('end' in body)) {
      await requireValidDraft(companyId, body.draft)
      return
    }
    if (!(await ruleService.hasVersionToEnd(companyId, body.ruleId, body.end.validTo))) {
      throw unprocessable('nothing_to_end', 'no current version of the rule reaches that date')
    }
  }

  const requireValidCreateDraft = async ({ c, companyId }: CheckArgs<never>): Promise<void> =>
    requireValidDraft(companyId, (await validBody(c, CreateRuleBodySchema)).draft)

  const requireValidVersionDraft = async ({ c, companyId }: CheckArgs<Rule>): Promise<void> =>
    requireValidDraft(companyId, (await validBody(c, RuleVersionWriteBodySchema)).draft)

  const loadRule = {
    key: 'rule',
    by: ({ companyId, id }: LoadArgs) => ruleService.getRule(companyId, id),
  } as const

  // Preview.

  const previewRequest = {
    query: z.strictObject({}),
    body: jsonBody(RulePreviewBodySchema),
  } satisfies RouteConfig['request']

  const previewRoute = createRoute({
    method: 'post',
    path: '/api/rules/preview',
    tags: ['rules'],
    summary: 'What a new rule, a new version or ending a rule would change',
    request: previewRequest,
    middleware: pipeline({
      request: previewRequest,
      role: hrOnly,
      eligibility: [requirePreviewRule, requirePreviewEdit],
    }),
    responses: {
      200: jsonResponse(
        'Matches, changes, overlaps and warnings, with the fingerprint a save must send back',
        RulePreviewResponseSchema,
      ),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(previewRoute, async (c) => {
    const body = await validBody(c, RulePreviewBodySchema)
    const preview = await ruleService.preview(companyIdOf(c), body)
    return c.json(preview, 200)
  })

  // Create.

  const createRequest = {
    query: z.strictObject({}),
    body: jsonBody(CreateRuleBodySchema),
  } satisfies RouteConfig['request']

  const createRuleRoute = createRoute({
    method: 'post',
    path: '/api/rules',
    tags: ['rules'],
    summary: 'Create a rule with its first version',
    request: createRequest,
    middleware: pipeline({
      request: createRequest,
      role: hrOnly,
      eligibility: [requireValidCreateDraft],
    }),
    responses: {
      201: jsonResponse(
        'The rule, its first version and its recompute job',
        RuleWriteResponseSchema,
      ),
      ...problemResponses(401, 403, 409, 422),
    },
  })

  app.openapi(createRuleRoute, async (c) => {
    const body = await validBody(c, CreateRuleBodySchema)
    const created = await ruleService.create({
      companyId: companyIdOf(c),
      actor: actorOf(c),
      body,
    })
    return c.json(created, 201)
  })

  // A new version.

  const versionRequest = {
    params: IdParamsSchema,
    query: z.strictObject({}),
    body: jsonBody(RuleVersionWriteBodySchema),
  } satisfies RouteConfig['request']

  const versionRoute = createRoute({
    method: 'post',
    path: '/api/rules/{id}/versions',
    tags: ['rules'],
    summary: 'Save a new version of a rule over a date range',
    request: versionRequest,
    middleware: pipeline({
      request: versionRequest,
      role: hrOnly,
      load: loadRule,
      eligibility: [requireValidVersionDraft],
    }),
    responses: {
      201: jsonResponse('The saved version and its recompute job', RuleWriteResponseSchema),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(versionRoute, async (c) => {
    const body = await validBody(c, RuleVersionWriteBodySchema)
    const saved = await ruleService.saveVersion({
      companyId: companyIdOf(c),
      actor: actorOf(c),
      ruleId: c.var.rule.id,
      body,
    })
    return c.json(saved, 201)
  })

  // End.

  const endRequest = {
    params: IdParamsSchema,
    query: z.strictObject({}),
    body: jsonBody(EndRuleBodySchema),
  } satisfies RouteConfig['request']

  const endRoute = createRoute({
    method: 'post',
    path: '/api/rules/{id}/end',
    tags: ['rules'],
    summary: 'End a rule from a date',
    request: endRequest,
    middleware: pipeline({ request: endRequest, role: hrOnly, load: loadRule }),
    responses: {
      200: jsonResponse(
        'The version that now ends the rule and its recompute job',
        EndRuleResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(endRoute, async (c) => {
    const body = await validBody(c, EndRuleBodySchema)
    const ended = await ruleService.end({
      companyId: companyIdOf(c),
      actor: actorOf(c),
      ruleId: c.var.rule.id,
      body,
    })
    return c.json(ended, 200)
  })

  // Reads.

  const listRequest = { query: RuleListQuerySchema } satisfies RouteConfig['request']

  const listRoute = createRoute({
    method: 'get',
    path: '/api/rules',
    tags: ['rules'],
    summary: 'Rules of the active company',
    request: listRequest,
    middleware: pipeline({ request: listRequest, role: hrOnly }),
    responses: {
      200: jsonResponse('One page of rules, by name', RulePageSchema),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(listRoute, async (c) => {
    const page = await ruleService.list(companyIdOf(c), c.req.valid('query'))
    return c.json(page, 200)
  })

  const detailRequest = {
    params: IdParamsSchema,
    query: z.strictObject({}),
  } satisfies RouteConfig['request']

  const detailRoute = createRoute({
    method: 'get',
    path: '/api/rules/{id}',
    tags: ['rules'],
    summary: 'A rule with its current versions',
    request: detailRequest,
    middleware: pipeline({ request: detailRequest, role: hrOnly, load: loadRule }),
    responses: {
      200: jsonResponse('The rule and its current versions by start date', RuleDetailSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(detailRoute, async (c) => {
    const detail = await ruleService.detail(companyIdOf(c), c.var.rule)
    return c.json(detail, 200)
  })

  const versionsRequest = {
    params: IdParamsSchema,
    query: RuleVersionsQuerySchema,
  } satisfies RouteConfig['request']

  const versionsRoute = createRoute({
    method: 'get',
    path: '/api/rules/{id}/versions',
    tags: ['rules'],
    summary: 'The versions of a rule, superseded ones on request',
    request: versionsRequest,
    middleware: pipeline({ request: versionsRequest, role: hrOnly, load: loadRule }),
    responses: {
      200: jsonResponse('The versions of the rule by version number', RuleVersionListSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(versionsRoute, async (c) => {
    const query = c.req.valid('query')
    const versions = await ruleService.versions(
      companyIdOf(c),
      c.var.rule,
      query.includeSuperseded ?? false,
    )
    return c.json(versions, 200)
  })

  return app
}
