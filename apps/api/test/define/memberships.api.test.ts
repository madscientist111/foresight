import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  AddMemberResponse,
  GroupMemberList,
  PatchMembershipResponse,
  ProblemDetails,
} from '@foresight/contracts'
import { listEventsForEntity } from '../../src/db/queries/events.queries.js'
import { getGroupMembershipById } from '../../src/db/queries/group_memberships.queries.js'
import { getRecomputeJobById, listQueuedJobs } from '../../src/db/queries/recompute_jobs.queries.js'
import {
  groupMemberships,
  type GroupMembership as GroupMembershipRow,
} from '../../src/db/schema/inputs.js'
import { groups } from '../../src/db/schema/reference.js'
import { events, type Event, type RecomputeJob } from '../../src/db/schema/system.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn, TEST_ORIGIN } from '../helpers/auth.js'
import { createFixtures, type Builders, type CompanyRef } from '../fixtures/index.js'

type FxUser = Awaited<ReturnType<Builders['user']>>
type FxEmployee = Awaited<ReturnType<Builders['employee']>>

/** UUIDv7 as the app makes it: version 7, RFC 9562 variant. */
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const jsonRequest = (method: 'POST' | 'PATCH', body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
  body: JSON.stringify(body),
})

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

describe('group membership routes', () => {
  let t: TestApp
  let fx: Builders

  let coA: CompanyRef
  let coB: CompanyRef

  let priya: FxEmployee
  let sam: FxEmployee
  let empB: FxEmployee

  let hrA: FxUser
  let hrB: FxUser
  let employeeUser: FxUser

  // One group per concern, so a test's rows never overlap another test's rows.
  let groupA: string
  let groupA2: string
  let groupArchived: string
  let groupB: string
  let groupPatch: string
  let groupGet: string

  let hrCookie: string
  let employeeCookie: string
  let hrBCookie: string

  const asHr = (path: string, init?: RequestInit): Promise<Response> =>
    asUser(t.app, hrCookie)(path, init)

  const addMember = (groupId: string, body: unknown): Promise<Response> =>
    asHr(`/api/groups/${groupId}/members`, jsonRequest('POST', body))

  const patchMembership = (membershipId: string, body: unknown): Promise<Response> =>
    asHr(`/api/group-memberships/${membershipId}`, jsonRequest('PATCH', body))

  /** Fixture rows are the exact state a case needs: a membership range nobody wrote through the API. */
  const membershipIn = (
    groupId: string,
    employeeId: string,
    spec: { validFrom: string; validTo?: string | null },
  ): Promise<string> => fx.membership(coA, { groupId, employeeId, ...spec })

  const employeeNamed = (fullName: string): Promise<FxEmployee> =>
    fx.employee(coA, { fullName, versions: [{ validFrom: '2024-01-01' }] })

  const membershipRowsFor = (employeeId: string): Promise<GroupMembershipRow[]> =>
    t.db
      .select()
      .from(groupMemberships)
      .where(
        and(
          eq(groupMemberships.companyId, coA.companyId),
          eq(groupMemberships.employeeId, employeeId),
        ),
      )
      .orderBy(asc(groupMemberships.validFrom), asc(groupMemberships.id))

  /** Every audit row this resource wrote in company A, for the "no event was added" assertions. */
  const membershipEvents = (): Promise<Event[]> =>
    t.db
      .select()
      .from(events)
      .where(and(eq(events.companyId, coA.companyId), eq(events.entityType, 'group_membership')))
      .orderBy(asc(events.createdAt), asc(events.id))

  const jobOf = async (jobId: string | null): Promise<RecomputeJob | undefined> => {
    if (jobId === null) throw new Error('the response carried no jobId')
    return getRecomputeJobById(t.db, coA.companyId, jobId)
  }

  beforeAll(async () => {
    t = await createTestApp()
    fx = createFixtures(t.db, { auth: t.auth })

    coA = await fx.company({ name: 'Alpha', slug: 'alpha' })
    coB = await fx.company({ name: 'Beta', slug: 'beta', timezone: 'Europe/London' })

    priya = await fx.employee(coA, {
      fullName: 'Priya Patel',
      email: 'priya@alpha.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    sam = await fx.employee(coA, {
      fullName: 'Sam Silva',
      email: 'sam@alpha.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    empB = await fx.employee(coB, {
      fullName: 'Bob Beta',
      email: 'bob@beta.test',
      versions: [{ validFrom: '2024-01-01' }],
    })

    hrA = await fx.user(coA, {
      email: 'hr-a@alpha.test',
      role: 'hr_admin',
      password: 'pw-hrA-123456',
    })
    hrB = await fx.user(coB, {
      email: 'hr-b@beta.test',
      role: 'hr_admin',
      password: 'pw-hrB-123456',
    })
    employeeUser = await fx.user(coA, {
      email: 'sam@alpha.test',
      role: 'employee',
      password: 'pw-employeeA-123456',
      employeeId: sam.id,
    })

    groupA = await fx.group(coA, 'Engineering')
    groupA2 = await fx.group(coA, 'Leaders')
    groupArchived = await fx.group(coA, 'Former team')
    groupPatch = await fx.group(coA, 'Patch group')
    groupGet = await fx.group(coA, 'Designers')
    groupB = await fx.group(coB, 'Beta crew')

    // Archived through a direct update: the archive endpoint belongs to another worker.
    const archivedAt = new Date('2026-12-01T12:00:00Z')
    await t.db
      .update(groups)
      .set({ archivedAt, updatedAt: archivedAt })
      .where(eq(groups.id, groupArchived))

    hrCookie = await signIn(t.app, hrA.email, hrA.password)
    employeeCookie = await signIn(t.app, employeeUser.email, employeeUser.password)
    hrBCookie = await signIn(t.app, hrB.email, hrB.password)
  })

  afterAll(async () => {
    await t.close()
  })

  describe('POST /api/groups/{id}/members', () => {
    it('adds a member and queues a recompute from today when the range starts later', async () => {
      const res = await addMember(groupA, { employeeId: priya.id, validFrom: '2026-12-07' })

      expect(res.status).toBe(201)
      const body = (await res.json()) as AddMemberResponse
      const { membership } = body

      expect(membership).toMatchObject({
        groupId: groupA,
        employeeId: priya.id,
        validFrom: '2026-12-07',
        validTo: null,
        supersededAt: null,
      })
      expect(membership.id).toMatch(UUID_V7)
      expect(membership.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

      const recorded = await listEventsForEntity(
        t.db,
        coA.companyId,
        'group_membership',
        membership.id,
      )
      expect(recorded).toHaveLength(1)
      const event = recorded[0]
      expect(event).toMatchObject({
        action: 'group_membership.added',
        before: null,
        after: membership,
        actorType: 'user',
        actorId: hrA.id,
      })

      const job = await jobOf(body.jobId)
      expect(job).toMatchObject({
        status: 'queued',
        scopeKey: `emp:${priya.id}`,
        causeEventId: event?.id,
      })
      expect(job?.scope).toEqual({ type: 'employees', ids: [priya.id], from: '2026-12-06' })

      const queuedForPriya = (await listQueuedJobs(t.db, coA.companyId)).filter(
        (row) => row.scopeKey === `emp:${priya.id}`,
      )
      expect(queuedForPriya).toHaveLength(1)
    })

    it('queues one job per employee, keeping the earliest start', async () => {
      const first = await addMember(groupA, { employeeId: sam.id, validFrom: '2026-12-01' })
      expect(first.status).toBe(201)
      const firstBody = (await first.json()) as AddMemberResponse

      const second = await addMember(groupA2, { employeeId: sam.id, validFrom: '2026-01-01' })
      expect(second.status).toBe(201)
      const secondBody = (await second.json()) as AddMemberResponse

      expect(secondBody.jobId).toBe(firstBody.jobId)
      const queuedForSam = (await listQueuedJobs(t.db, coA.companyId)).filter(
        (row) => row.scopeKey === `emp:${sam.id}`,
      )
      expect(queuedForSam).toHaveLength(1)
      expect(queuedForSam[0]?.scope).toEqual({
        type: 'employees',
        ids: [sam.id],
        from: '2026-01-01',
      })
    })

    it('refuses a repeat add with 409 overlap and writes no event for it', async () => {
      const body = { employeeId: priya.id, validFrom: '2026-06-01' }
      const created = await addMember(groupA2, body)
      expect(created.status).toBe(201)
      const createdBody = (await created.json()) as AddMemberResponse

      const before = await membershipEvents()
      const repeat = await addMember(groupA2, body)
      expect(repeat.status).toBe(409)
      expect((await problemOf(repeat)).code).toBe('overlap')

      const after = await membershipEvents()
      expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id))
      expect(
        await listEventsForEntity(
          t.db,
          coA.companyId,
          'group_membership',
          createdBody.membership.id,
        ),
      ).toHaveLength(1)
    })

    it('refuses a range that ends before it starts with 422', async () => {
      const res = await addMember(groupA, {
        employeeId: sam.id,
        validFrom: '2026-05-01',
        validTo: '2026-05-01',
      })

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('validation_error')
      expect(problem.errors?.map((error) => error.path)).toContain('body.validTo')
    })

    it('refuses an unknown key with 422', async () => {
      const res = await addMember(groupA, {
        employeeId: sam.id,
        validFrom: '2026-05-01',
        colour: 'red',
      })

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('validation_error')
      // zod reports an unrecognised key on the object itself, so the path is the body.
      expect(problem.errors?.[0]?.path).toBe('body')
      expect(problem.errors?.[0]?.message).toContain('colour')
    })

    it('refuses an employee of another company with 422 unknown_reference', async () => {
      const res = await addMember(groupA, { employeeId: empB.id, validFrom: '2026-05-01' })

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('unknown_reference')
      expect(problem.errors?.map((error) => error.path)).toContain('body.employeeId')
    })

    it('refuses an add to an archived group with 422 group_archived', async () => {
      const res = await addMember(groupArchived, {
        employeeId: sam.id,
        validFrom: '2026-05-01',
      })

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('group_archived')
    })

    it('hides a group of another company behind 404', async () => {
      const res = await addMember(groupB, { employeeId: sam.id, validFrom: '2026-05-01' })

      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })

    it('answers 401 without a session', async () => {
      const res = await t.app.request(
        `/api/groups/${groupA}/members`,
        jsonRequest('POST', { employeeId: sam.id, validFrom: '2026-05-01' }),
      )

      expect(res.status).toBe(401)
      expect((await problemOf(res)).code).toBe('unauthenticated')
    })

    it('forbids the employee role with 403', async () => {
      const res = await asUser(t.app, employeeCookie)(
        `/api/groups/${groupA}/members`,
        jsonRequest('POST', { employeeId: sam.id, validFrom: '2026-05-01' }),
      )

      expect(res.status).toBe(403)
      expect((await problemOf(res)).code).toBe('forbidden')
    })
  })

  describe('PATCH /api/group-memberships/{id}', () => {
    it('shortens an open membership, superseding the old row and recomputing from today', async () => {
      const employee = await employeeNamed('Nadia Novak')
      const membershipId = await membershipIn(groupPatch, employee.id, {
        validFrom: '2026-01-01',
      })

      const res = await patchMembership(membershipId, { validTo: '2027-02-01' })
      expect(res.status).toBe(200)
      const body = (await res.json()) as PatchMembershipResponse

      expect(body.membership).toMatchObject({
        groupId: groupPatch,
        employeeId: employee.id,
        validFrom: '2026-01-01',
        validTo: '2027-02-01',
        supersededAt: null,
      })
      expect(body.membership.id).not.toBe(membershipId)

      const old = await getGroupMembershipById(t.db, coA.companyId, membershipId)
      expect(old?.supersededAt).not.toBeNull()
      expect(await membershipRowsFor(employee.id)).toHaveLength(2)

      const recorded = await listEventsForEntity(
        t.db,
        coA.companyId,
        'group_membership',
        body.membership.id,
      )
      expect(recorded).toHaveLength(1)
      const event = recorded[0]
      expect(event).toMatchObject({
        action: 'group_membership.changed',
        after: body.membership,
      })
      expect(event?.before).toMatchObject({
        id: membershipId,
        groupId: groupPatch,
        employeeId: employee.id,
        validFrom: '2026-01-01',
        validTo: null,
      })

      const job = await jobOf(body.jobId)
      expect(job?.scope).toEqual({ type: 'employees', ids: [employee.id], from: '2026-12-06' })
    })

    it('recomputes from the new end when it is in the past', async () => {
      const employee = await employeeNamed('Omar Okafor')
      const membershipId = await membershipIn(groupPatch, employee.id, {
        validFrom: '2026-01-01',
      })

      const res = await patchMembership(membershipId, { validTo: '2026-10-01' })
      expect(res.status).toBe(200)
      const body = (await res.json()) as PatchMembershipResponse

      const job = await jobOf(body.jobId)
      expect(job?.scope).toEqual({ type: 'employees', ids: [employee.id], from: '2026-10-01' })
    })

    it('answers the same validTo again with jobId null and no new event', async () => {
      const employee = await employeeNamed('Pia Petrov')
      const membershipId = await membershipIn(groupPatch, employee.id, {
        validFrom: '2026-02-01',
      })

      const first = await patchMembership(membershipId, { validTo: '2026-11-15' })
      expect(first.status).toBe(200)
      const firstBody = (await first.json()) as PatchMembershipResponse

      const before = await membershipEvents()
      const again = await patchMembership(firstBody.membership.id, { validTo: '2026-11-15' })
      expect(again.status).toBe(200)
      const againBody = (await again.json()) as PatchMembershipResponse

      expect(againBody).toEqual({ membership: firstBody.membership, jobId: null })
      expect((await membershipEvents()).map((row) => row.id)).toEqual(before.map((row) => row.id))
      expect(await membershipRowsFor(employee.id)).toHaveLength(2)
    })

    it('answers 404 for the superseded row id', async () => {
      const employee = await employeeNamed('Quinn Quill')
      const membershipId = await membershipIn(groupPatch, employee.id, {
        validFrom: '2026-03-01',
      })

      const shortened = await patchMembership(membershipId, { validTo: '2026-09-01' })
      expect(shortened.status).toBe(200)

      const res = await patchMembership(membershipId, { validTo: '2026-10-01' })
      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })

    it('refuses a validTo before the start with 422 invalid_range', async () => {
      const employee = await employeeNamed('Rita Reyes')
      const membershipId = await membershipIn(groupPatch, employee.id, {
        validFrom: '2026-01-01',
      })

      const res = await patchMembership(membershipId, { validTo: '2025-12-31' })
      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('invalid_range')
      expect(problem.errors?.map((error) => error.path)).toContain('body.validTo')
      expect(await membershipRowsFor(employee.id)).toHaveLength(1)
    })

    it('refuses to lengthen into another current membership with 409 overlap', async () => {
      const employee = await employeeNamed('Uma Underwood')
      const firstId = await membershipIn(groupPatch, employee.id, {
        validFrom: '2026-01-01',
        validTo: '2026-03-01',
      })
      await membershipIn(groupPatch, employee.id, { validFrom: '2026-04-01' })

      const before = await membershipEvents()
      const res = await patchMembership(firstId, { validTo: '2026-05-01' })
      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('overlap')

      const rows = await membershipRowsFor(employee.id)
      expect(rows).toHaveLength(2)
      expect(rows.every((row) => row.supersededAt === null)).toBe(true)
      expect((await membershipEvents()).map((row) => row.id)).toEqual(before.map((row) => row.id))
    })

    it('hides a membership of another company behind 404', async () => {
      const employee = await employeeNamed('Vera Vance')
      const membershipId = await membershipIn(groupPatch, employee.id, {
        validFrom: '2026-01-01',
      })

      const res = await asUser(t.app, hrBCookie)(
        `/api/group-memberships/${membershipId}`,
        jsonRequest('PATCH', { validTo: '2026-12-01' }),
      )
      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })
  })

  describe('GET /api/groups/{id}/members', () => {
    beforeAll(async () => {
      await fx.membership(coA, {
        groupId: groupGet,
        employeeId: priya.id,
        validFrom: '2026-01-01',
        validTo: '2026-11-01',
      })
      await fx.membership(coA, {
        groupId: groupGet,
        employeeId: priya.id,
        validFrom: '2026-11-01',
        validTo: null,
      })
      await fx.membership(coA, {
        groupId: groupGet,
        employeeId: sam.id,
        validFrom: '2026-12-07',
        validTo: null,
      })
    })

    it('lists the members on today with the employee summary', async () => {
      const res = await asHr(`/api/groups/${groupGet}/members`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as GroupMemberList

      expect(body.items).toHaveLength(1)
      expect(body.items[0]?.employee).toEqual({
        id: priya.id,
        fullName: 'Priya Patel',
        email: 'priya@alpha.test',
      })
      expect(body.items[0]?.membership).toMatchObject({
        groupId: groupGet,
        employeeId: priya.id,
        validFrom: '2026-11-01',
        validTo: null,
      })
    })

    it('takes an asOf date and lists by employee name', async () => {
      const res = await asHr(`/api/groups/${groupGet}/members?asOf=2026-12-07`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as GroupMemberList

      expect(body.items.map((item) => item.employee.fullName)).toEqual(['Priya Patel', 'Sam Silva'])
      expect(body.items[1]?.membership).toMatchObject({
        employeeId: sam.id,
        validFrom: '2026-12-07',
      })
    })

    it('does not list a membership that ended before asOf', async () => {
      const res = await asHr(`/api/groups/${groupGet}/members?asOf=2026-10-15`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as GroupMemberList

      expect(body.items).toHaveLength(1)
      expect(body.items[0]?.membership).toMatchObject({
        employeeId: priya.id,
        validFrom: '2026-01-01',
        validTo: '2026-11-01',
      })
    })

    it('refuses an asOf that is not a date with 422', async () => {
      const res = await asHr(`/api/groups/${groupGet}/members?asOf=tomorrow`)

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('validation_error')
    })

    it('hides a group of another company behind 404', async () => {
      const res = await asHr(`/api/groups/${groupB}/members`)

      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })
  })
})
