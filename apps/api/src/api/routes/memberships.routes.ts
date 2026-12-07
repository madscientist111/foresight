import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import {
  AddMemberBodySchema,
  AddMemberResponseSchema,
  GroupMemberListSchema,
  GroupMembersQuerySchema,
  IdParamsSchema,
  PatchMembershipBodySchema,
  PatchMembershipResponseSchema,
} from '@foresight/contracts'
import { employeeQueries } from '../../db/queries/employees.queries.js'
import {
  getCurrentGroupMembershipById,
  insertGroupMembership,
  listMembersOfGroupOn,
  supersedeGroupMemberships,
} from '../../db/queries/group_memberships.queries.js'
import { groupQueries } from '../../db/queries/groups.queries.js'
import type { Group, GroupMembership as GroupMembershipRow } from '../../db/schema/index.js'
import { createMembershipService } from '../../define/membership.service.js'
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

/** Archived groups keep their history but take no new members. */
const requireLiveGroup = ({ record }: CheckArgs<Group>): void => {
  if (record.archivedAt !== null) throw unprocessable('group_archived', 'the group is archived')
}

/** A membership whose new end is not after its start covers no days at all. */
const requireValidEnd = async ({ c, record }: CheckArgs<GroupMembershipRow>): Promise<void> => {
  const body = await validBody(c, PatchMembershipBodySchema)
  if (body.validTo !== null && body.validTo <= record.validFrom) {
    throw unprocessable('invalid_range', 'validTo must be after validFrom', [
      { path: 'body.validTo', message: 'validTo must be after validFrom' },
    ])
  }
}

/**
 * Group memberships: an employee is in a group for a date range, so a rule that includes the
 * group keeps holding for as long as they were in it. HR only, always inside the caller's company.
 */
export const createMembershipRoutes = (deps: DefineRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const base = defineBase(deps)
  const pipeline = createPipeline(deps.resolveSession)
  const membershipService = createMembershipService({
    db: base.db,
    clock: base.clock,
    recordChange: base.recordChange,
    getGroupById: groupQueries.getGroupById,
    getEmployeeById: employeeQueries.getEmployeeById,
    insertGroupMembership,
    getCurrentGroupMembershipById,
    supersedeGroupMemberships,
    listMembersOfGroupOn,
  })

  const requireMemberEmployee = async ({ c, companyId }: CheckArgs<Group>): Promise<void> => {
    const body = await validBody(c, AddMemberBodySchema)
    const employee = await membershipService.getMemberEmployee(companyId, body.employeeId)
    if (employee === undefined) {
      throw unprocessable('unknown_reference', 'the employee does not exist in this company', [
        { path: 'body.employeeId', message: 'no employee with that id in this company' },
      ])
    }
  }

  const loadGroup = {
    key: 'group',
    by: ({ companyId, id }: LoadArgs) => membershipService.getGroup(companyId, id),
  } as const

  const addRequest = {
    params: IdParamsSchema,
    query: z.strictObject({}),
    body: jsonBody(AddMemberBodySchema),
  } satisfies RouteConfig['request']

  const addRoute = createRoute({
    method: 'post',
    path: '/api/groups/{id}/members',
    tags: ['groups'],
    summary: 'Add an employee to a group from a date',
    request: addRequest,
    middleware: pipeline({
      request: addRequest,
      role: hrOnly,
      load: loadGroup,
      eligibility: [requireLiveGroup, requireMemberEmployee],
    }),
    responses: {
      201: jsonResponse(
        'The membership that was created and its recompute job',
        AddMemberResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(addRoute, async (c) => {
    const body = await validBody(c, AddMemberBodySchema)
    const created = await membershipService.addMember({
      companyId: companyIdOf(c),
      groupId: c.var.group.id,
      actor: actorOf(c),
      body,
    })
    return c.json(created, 201)
  })

  const listRequest = {
    params: IdParamsSchema,
    query: GroupMembersQuerySchema,
  } satisfies RouteConfig['request']

  const listRoute = createRoute({
    method: 'get',
    path: '/api/groups/{id}/members',
    tags: ['groups'],
    summary: 'Employees in a group on a date',
    request: listRequest,
    middleware: pipeline({
      request: listRequest,
      role: hrOnly,
      load: loadGroup,
    }),
    responses: {
      200: jsonResponse('Current members of the group, by employee name', GroupMemberListSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(listRoute, async (c) => {
    const query = c.req.valid('query')
    const members = await membershipService.listMembers({
      companyId: companyIdOf(c),
      groupId: c.var.group.id,
      asOf: query.asOf,
    })
    return c.json(members, 200)
  })

  const patchRequest = {
    params: IdParamsSchema,
    query: z.strictObject({}),
    body: jsonBody(PatchMembershipBodySchema),
  } satisfies RouteConfig['request']

  const patchRoute = createRoute({
    method: 'patch',
    path: '/api/group-memberships/{id}',
    tags: ['groups'],
    summary: 'Close a group membership at a date',
    request: patchRequest,
    middleware: pipeline({
      request: patchRequest,
      role: hrOnly,
      load: {
        key: 'membership',
        by: ({ companyId, id }: LoadArgs) => membershipService.getCurrentMembership(companyId, id),
      },
      eligibility: [requireValidEnd],
    }),
    responses: {
      200: jsonResponse(
        'The membership after the change; jobId is null when the end did not change',
        PatchMembershipResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(patchRoute, async (c) => {
    const body = await validBody(c, PatchMembershipBodySchema)
    const changed = await membershipService.patchMembership({
      companyId: companyIdOf(c),
      actor: actorOf(c),
      membership: c.var.membership,
      body,
    })
    return c.json(changed, 200)
  })

  return app
}
