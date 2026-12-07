import type {
  AddMemberBody,
  AddMemberResponse,
  GroupMembership as GroupMembershipResponse,
  GroupMemberItem,
  GroupMemberList,
  PatchMembershipBody,
  PatchMembershipResponse,
} from '@foresight/contracts'
import { withDbErrors } from '../api/db-errors.js'
import type { Db } from '../db/client.js'
import { getEmployeeById } from '../db/queries/employees.queries.js'
import {
  getCurrentGroupMembershipById,
  insertGroupMembership,
  listMembersOfGroupOn,
  supersedeGroupMemberships,
  type GroupMemberOn,
} from '../db/queries/group_memberships.queries.js'
import { getGroupById } from '../db/queries/groups.queries.js'
import type { Group, GroupMembership as GroupMembershipRow } from '../db/schema/index.js'
import { inTransaction } from '../db/tx.js'
import type { Clock } from '../lib/clock.js'
import type { IsoDate } from '../lib/dates.js'
import { uuidv7 } from '../lib/uuid.js'
import { changedFrom, jobFrom, type Dated } from './changed-from.js'
import { empJob } from './jobs.js'
import type { RecordChange } from './record-change.js'

export type MembershipServiceDeps = {
  db: Db
  clock: Clock
  recordChange: RecordChange
  getGroupById: typeof getGroupById
  getEmployeeById: typeof getEmployeeById
  insertGroupMembership: typeof insertGroupMembership
  getCurrentGroupMembershipById: typeof getCurrentGroupMembershipById
  supersedeGroupMemberships: typeof supersedeGroupMemberships
  listMembersOfGroupOn: typeof listMembersOfGroupOn
}

export type MembershipActor = { id: string }

/** The response and audit shape of a membership row: instants become ISO strings. */
const toMembership = (row: GroupMembershipRow): GroupMembershipResponse => ({
  id: row.id,
  groupId: row.groupId,
  employeeId: row.employeeId,
  validFrom: row.validFrom,
  validTo: row.validTo,
  recordedAt: row.recordedAt.toISOString(),
  supersededAt: row.supersededAt === null ? null : row.supersededAt.toISOString(),
})

// What `changedFrom` compares: the range and the row identity that makes it one membership.
const dated = (row: GroupMembershipRow): Dated => ({
  validFrom: row.validFrom,
  validTo: row.validTo,
  content: { groupId: row.groupId, employeeId: row.employeeId },
})

const toMemberItem = (row: GroupMemberOn): GroupMemberItem => ({
  membership: toMembership(row.membership),
  employee: row.employee,
})

/**
 * Group memberships: adding a person to a group and closing the range early. Every write
 * supersedes rather than edits, writes one audit event and queues one `emp:` recompute in the
 * same transaction, so the member's assignments are rewritten from the day the range changed.
 */
export const createMembershipService = (deps: MembershipServiceDeps) => {
  const getGroup = (companyId: string, id: string): Promise<Group | undefined> =>
    deps.getGroupById(deps.db, companyId, id)

  const getCurrentMembership = (
    companyId: string,
    id: string,
  ): Promise<GroupMembershipRow | undefined> =>
    deps.getCurrentGroupMembershipById(deps.db, companyId, id)

  const getMemberEmployee = (companyId: string, employeeId: string) =>
    deps.getEmployeeById(deps.db, companyId, employeeId)

  const addMember = async (input: {
    companyId: string
    groupId: string
    actor: MembershipActor
    body: AddMemberBody
  }): Promise<AddMemberResponse> => {
    const now = deps.clock.now()
    const today = deps.clock.today()

    return withDbErrors(() =>
      inTransaction(deps.db, async (tx) => {
        const row = await deps.insertGroupMembership(tx, input.companyId, {
          id: uuidv7(),
          groupId: input.groupId,
          employeeId: input.body.employeeId,
          validFrom: input.body.validFrom,
          validTo: input.body.validTo ?? null,
          recordedAt: now,
          supersededAt: null,
          createdAt: now,
          updatedAt: now,
        })
        const membership = toMembership(row)

        const { jobIds } = await deps.recordChange(tx, input.companyId, {
          actor: input.actor,
          entityType: 'group_membership',
          entityId: row.id,
          action: 'group_membership.added',
          before: null,
          after: membership,
          jobs: [empJob(row.employeeId, jobFrom([row.validFrom], today))],
          now,
        })
        const jobId = jobIds[0]
        if (jobId === undefined) throw new Error('a membership add queued no job')

        return { membership, jobId }
      }),
    )
  }

  const patchMembership = async (input: {
    companyId: string
    actor: MembershipActor
    membership: GroupMembershipRow
    body: PatchMembershipBody
  }): Promise<PatchMembershipResponse> => {
    // A repeat of the stored end changes nothing: no second row, event or job.
    if (input.body.validTo === input.membership.validTo) {
      return { membership: toMembership(input.membership), jobId: null }
    }

    const now = deps.clock.now()
    const today = deps.clock.today()

    return withDbErrors(() =>
      inTransaction(deps.db, async (tx) => {
        await deps.supersedeGroupMemberships(tx, input.companyId, [input.membership.id], now)

        const row = await deps.insertGroupMembership(tx, input.companyId, {
          id: uuidv7(),
          groupId: input.membership.groupId,
          employeeId: input.membership.employeeId,
          validFrom: input.membership.validFrom,
          validTo: input.body.validTo,
          recordedAt: now,
          supersededAt: null,
          createdAt: now,
          updatedAt: now,
        })
        const membership = toMembership(row)
        const from = jobFrom([changedFrom(dated(input.membership), dated(row))], today)

        const { jobIds } = await deps.recordChange(tx, input.companyId, {
          actor: input.actor,
          entityType: 'group_membership',
          entityId: row.id,
          action: 'group_membership.changed',
          before: toMembership(input.membership),
          after: membership,
          jobs: [empJob(row.employeeId, from)],
          now,
        })
        const jobId = jobIds[0]
        if (jobId === undefined) throw new Error('a membership change queued no job')

        return { membership, jobId }
      }),
    )
  }

  const listMembers = async (input: {
    companyId: string
    groupId: string
    asOf?: IsoDate
  }): Promise<GroupMemberList> => {
    const asOf = input.asOf ?? deps.clock.today()
    const rows = await deps.listMembersOfGroupOn(deps.db, input.companyId, input.groupId, asOf)
    return { items: rows.map(toMemberItem) }
  }

  return {
    getGroup,
    getCurrentMembership,
    getMemberEmployee,
    addMember,
    patchMembership,
    listMembers,
  }
}

export type MembershipService = ReturnType<typeof createMembershipService>
