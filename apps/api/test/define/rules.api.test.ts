import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  EndRuleResponse,
  ProblemDetails,
  RuleDetail,
  RuleDraft,
  RulePage,
  RulePreviewBody,
  RulePreviewResponse,
  RuleVersionList,
  RuleWriteResponse,
  VersionPreviewResponse,
  VersionWriteResponse,
} from '@foresight/contracts'
import {
  EndRuleResponseSchema,
  RuleDetailSchema,
  RulePreviewResponseSchema,
  RuleWriteResponseSchema,
  VersionPreviewResponseSchema,
  VersionWriteResponseSchema,
} from '@foresight/contracts'
import { listEventsForEntity } from '../../src/db/queries/events.queries.js'
import { countJobsForCompany, listQueuedJobs } from '../../src/db/queries/recompute_jobs.queries.js'
import { listAssignmentsForCompany } from '../../src/db/queries/policy_assignments.queries.js'
import {
  listCurrentVersionsForEmployee,
  listCurrentVersionsForEmployees,
} from '../../src/db/queries/employee_versions.queries.js'
import { listEmployees } from '../../src/db/queries/employees.queries.js'
import { getCategoryByKey } from '../../src/db/queries/categories.queries.js'
import { listLivePoliciesForCategory } from '../../src/db/queries/policies.queries.js'
import { listConditionsForRuleVersion } from '../../src/db/queries/rule_conditions.queries.js'
import { listGroupsForRuleVersion } from '../../src/db/queries/rule_condition_groups.queries.js'
import { listPoliciesForRuleVersion } from '../../src/db/queries/rule_version_policies.queries.js'
import { listCurrentVersionsForRule } from '../../src/db/queries/rule_versions.queries.js'
import { countRules, getRuleById, listRules } from '../../src/db/queries/rules.queries.js'
import {
  events,
  ruleVersions,
  type RuleVersion as RuleVersionRow,
} from '../../src/db/schema/index.js'
import { SEED_COMPANY_ID, SEED_PASSWORD } from '../../src/db/seed-data.js'
import { seed } from '../../src/db/seed.js'
import { inRange } from '../../src/lib/dates.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn, TEST_ORIGIN } from '../helpers/auth.js'
import {
  createFixtures,
  type Builders,
  type CategoryRef,
  type CompanyRef,
  type PolicyRef,
} from '../fixtures/index.js'
import {
  createTestClock,
  createTestRecompute,
  replaceEmployeeVersion,
} from '../recompute/helpers.js'

type Caller = ReturnType<typeof asUser>
type FxUser = Awaited<ReturnType<Builders['user']>>
type FxEmployee = Awaited<ReturnType<Builders['employee']>>
type FxRule = Awaited<ReturnType<Builders['rule']>>
/** The values a condition row holds; the column is jsonb, so reading it back needs narrowing. */
type ConditionValues = RuleDraft['groups'][number]['conditions'][number]['values']

/** The pinned demo date createTestApp hands the routes. */
const TODAY = '2026-12-06'
/** A well-formed fingerprint no preview ever handed out. */
const STALE = '0'.repeat(64)
/** UUIDv7 as the app makes it: version 7, RFC 9562 variant. */
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const bodyOf = async <T>(res: Response): Promise<T> => (await res.json()) as T

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
  body: JSON.stringify(body),
})

const required = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`missing ${what}`)
  return value
}

/** Every rule call the routes offer, wired to one logged-in HR caller. */
const ruleApi = (asHr: Caller) => ({
  preview: (body: unknown): Promise<Response> => asHr('/api/rules/preview', postJson(body)),
  create: (draft: RuleDraft, fingerprint: string): Promise<Response> =>
    asHr('/api/rules', postJson({ draft, fingerprint })),
  saveVersion: (
    ruleId: string,
    draft: RuleDraft,
    fingerprint: string,
    expectedVersion: number,
  ): Promise<Response> =>
    asHr(`/api/rules/${ruleId}/versions`, postJson({ draft, fingerprint, expectedVersion })),
  endRule: (ruleId: string, validTo: string, fingerprint: string): Promise<Response> =>
    asHr(`/api/rules/${ruleId}/end`, postJson({ validTo, fingerprint })),
  detail: (ruleId: string): Promise<Response> => asHr(`/api/rules/${ruleId}`),
  versions: (ruleId: string, includeSuperseded = false): Promise<Response> =>
    asHr(`/api/rules/${ruleId}/versions${includeSuperseded ? '?includeSuperseded=true' : ''}`),
  get: (path: string): Promise<Response> => asHr(path),
})

/**
 * The draft HR edits. `policies` and `from` are named for what they mean at a call site; the rest
 * of the body is passed through unchanged.
 */
const draftOf = (input: {
  name: string
  policies: string[]
  from: string
  groups: RuleDraft['groups']
  to?: string | null
  priority?: number | null
}): RuleDraft => ({
  name: input.name,
  policyIds: input.policies,
  validFrom: input.from,
  ...(input.to === undefined ? {} : { validTo: input.to }),
  ...(input.priority === undefined ? {} : { priority: input.priority }),
  groups: input.groups,
})

/** The one group most cases need: the employees whose `country` is `code`. */
const inCountry = (code: string): RuleDraft['groups'] => [
  { kind: 'include', conditions: [{ field: 'country', operator: 'is', values: [code] }] },
]

/** A preview that must succeed, checked against the response schema as well as its fields. */
const previewOf = async (
  api: ReturnType<typeof ruleApi>,
  body: RulePreviewBody,
): Promise<RulePreviewResponse> => {
  const res = await api.preview(body)
  expect(res.status).toBe(200)
  const preview = await bodyOf<RulePreviewResponse>(res)
  expect(RulePreviewResponseSchema.safeParse(preview).success).toBe(true)
  return preview
}

describe('rule routes', () => {
  let t: TestApp
  let fx: Builders
  /** The rule the "a new rule" case created; later cases read it from another company's session. */
  let createdRuleId: string

  type PayWorld = {
    co: CompanyRef
    hr: Caller
    api: ReturnType<typeof ruleApi>
    pay: CategoryRef
    monthly: PolicyRef
    weekly: PolicyRef
    biWeekly: PolicyRef
  }

  /**
   * A company with one HR login and a `pay_schedule` category that holds one policy at a time:
   * Monthly is the default from 2020-01-01, Weekly and Bi-Weekly are the alternatives.
   */
  const payWorld = async (slug: string): Promise<PayWorld> => {
    const co = await fx.company({ name: slug, slug })
    const hr = await fx.user(co, {
      email: `hr@${slug}.test`,
      role: 'hr_admin',
      password: 'pw-rules-123456',
    })
    const cookie = await signIn(t.app, hr.email, hr.password)
    const hrCaller = asUser(t.app, cookie)
    const api = ruleApi(hrCaller)

    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const monthly = await fx.policy(co, pay, 'Monthly')
    await fx.categoryDefault(co, pay, monthly, { validFrom: '2020-01-01' })
    const weekly = await fx.policy(co, pay, 'Weekly')
    const biWeekly = await fx.policy(co, pay, 'Bi-Weekly')

    return { co, hr: hrCaller, api, pay, monthly, weekly, biWeekly }
  }

  /** Every version of a rule, superseded rows included, oldest version number first. */
  const allVersionsOf = (companyId: string, ruleId: string): Promise<RuleVersionRow[]> =>
    t.db
      .select()
      .from(ruleVersions)
      .where(and(eq(ruleVersions.companyId, companyId), eq(ruleVersions.ruleId, ruleId)))
      .orderBy(asc(ruleVersions.version))

  /** One version's groups with their conditions, in the shape the editor sends. */
  const groupsOf = async (
    companyId: string,
    ruleVersionId: string,
  ): Promise<RuleDraft['groups']> => {
    const groups = await listGroupsForRuleVersion(t.db, companyId, ruleVersionId)
    const conditions = await listConditionsForRuleVersion(t.db, companyId, ruleVersionId)
    return groups
      .toSorted((a, b) => (a.kind === b.kind ? a.position - b.position : a.kind < b.kind ? -1 : 1))
      .map((group) => ({
        kind: group.kind,
        conditions: conditions
          .filter((condition) => condition.groupId === group.id)
          .toSorted((a, b) => a.position - b.position)
          .map((condition) => ({
            field: condition.field,
            operator: condition.operator,
            values: condition.values as ConditionValues,
          })),
      }))
  }

  const eventCount = async (companyId: string): Promise<number> =>
    (await t.db.select({ id: events.id }).from(events).where(eq(events.companyId, companyId)))
      .length

  const ruleEventCount = async (companyId: string): Promise<number> =>
    (
      await t.db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.companyId, companyId), eq(events.entityType, 'rule')))
    ).length

  const queuedRuleJobs = async (companyId: string): Promise<number> =>
    (await listQueuedJobs(t.db, companyId)).filter((job) =>
      (job.scopeKey ?? '').startsWith('rule:'),
    ).length

  beforeAll(async () => {
    t = await createTestApp()
    fx = createFixtures(t.db, { auth: t.auth })
  })

  afterAll(async () => {
    await t.close()
  })

  describe('a new rule', () => {
    let world: PayWorld
    let ann: FxEmployee
    let ben: FxEmployee

    const usWeekly = (): RuleDraft =>
      draftOf({
        name: 'US weekly',
        policies: [world.weekly.id],
        from: '2026-01-01',
        groups: inCountry('US'),
      })

    beforeAll(async () => {
      world = await payWorld('rules-create')
      ann = await fx.employee(world.co, {
        fullName: 'Ann Creator',
        email: 'ann@rules-create.test',
        versions: [{ validFrom: '2024-01-01', country: 'US' }],
      })
      ben = await fx.employee(world.co, {
        fullName: 'Ben Creator',
        email: 'ben@rules-create.test',
        versions: [{ validFrom: '2024-01-01', country: 'GB' }],
      })
    })

    it('previews the change it would make on the demo date', async () => {
      const preview = await previewOf(world.api, { draft: usWeekly() })

      expect(preview.evaluatedOn).toBe(TODAY)
      expect(preview.matchCount).toBe(1)
      expect(preview.changes).toEqual([
        {
          employeeId: ann.id,
          categoryId: world.pay.id,
          fromPolicyIds: [world.monthly.id],
          toPolicyIds: [world.weekly.id],
        },
      ])
      expect(preview.overlaps).toEqual([])
      // Ben is in GB: the US draft neither matches him nor changes anything for him.
      expect(preview.changes.some((change) => change.employeeId === ben.id)).toBe(false)
      expect(preview.warnings).toEqual(['Rewrites assignments from 2026-01-01.'])
      expect(preview.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    })

    it('creates the rule with its version, condition rows, event and job', async () => {
      const preview = await previewOf(world.api, { draft: usWeekly() })
      const res = await world.api.create(usWeekly(), preview.fingerprint)

      expect(res.status).toBe(201)
      const created = await bodyOf<RuleWriteResponse>(res)
      expect(RuleWriteResponseSchema.safeParse(created).success).toBe(true)
      createdRuleId = created.ruleId
      expect(created.ruleId).toMatch(UUID_V7)
      expect(created.versionId).toMatch(UUID_V7)

      const rule = await getRuleById(t.db, world.co.companyId, created.ruleId)
      expect(rule?.name).toBe('US weekly')
      expect(rule?.companyId).toBe(world.co.companyId)

      const current = await listCurrentVersionsForRule(t.db, world.co.companyId, created.ruleId)
      expect(current).toHaveLength(1)
      const version = required(current[0], 'the created rule version')
      expect(version).toMatchObject({
        id: created.versionId,
        version: 1,
        validFrom: '2026-01-01',
        validTo: null,
        priority: null,
        supersededAt: null,
      })

      const policies = await listPoliciesForRuleVersion(t.db, world.co.companyId, created.versionId)
      expect(policies.map((row) => row.policyId)).toEqual([world.weekly.id])

      const groups = await listGroupsForRuleVersion(t.db, world.co.companyId, created.versionId)
      expect(groups.map((row) => ({ kind: row.kind, position: row.position }))).toEqual([
        { kind: 'include', position: 0 },
      ])
      const conditions = await listConditionsForRuleVersion(
        t.db,
        world.co.companyId,
        created.versionId,
      )
      expect(
        conditions.map((row) => ({
          groupId: row.groupId,
          field: row.field,
          operator: row.operator,
          values: row.values,
          position: row.position,
        })),
      ).toEqual([
        {
          groupId: required(groups[0], 'the include group').id,
          field: 'country',
          operator: 'is',
          values: ['US'],
          position: 0,
        },
      ])

      const recorded = await listEventsForEntity(t.db, world.co.companyId, 'rule', created.ruleId)
      expect(
        recorded.map((event) => ({
          entityType: event.entityType,
          action: event.action,
          before: event.before,
        })),
      ).toEqual([{ entityType: 'rule', action: 'rule.created', before: null }])

      const jobs = (await listQueuedJobs(t.db, world.co.companyId)).filter(
        (job) => job.scopeKey === `rule:${created.ruleId}`,
      )
      expect(jobs).toHaveLength(1)
      expect(required(jobs[0], 'the rule job').scope).toEqual({
        type: 'rule',
        ruleId: created.ruleId,
        from: '2026-01-01',
      })
      expect(jobs[0]?.id).toBe(created.jobId)
    })

    it('reads the rule back with its current version', async () => {
      const res = await world.api.detail(createdRuleId)
      expect(res.status).toBe(200)
      const detail = await bodyOf<RuleDetail>(res)
      expect(RuleDetailSchema.safeParse(detail).success).toBe(true)

      expect(detail).toMatchObject({
        id: createdRuleId,
        name: 'US weekly',
        latestVersion: 1,
        status: 'live',
      })
      expect(detail.versions).toHaveLength(1)
      const version = required(detail.versions[0], 'the current version')
      expect(version.policyIds).toEqual([world.weekly.id])
      expect(version.groups).toEqual(usWeekly().groups)
    })

    it('lists it by name and keeps it out of the ended rules', async () => {
      const found = await world.api.get('/api/rules?query=weekly')
      expect(found.status).toBe(200)
      const page = await bodyOf<RulePage>(found)
      expect(page.items.map((item) => item.id)).toContain(createdRuleId)

      const ended = await world.api.get('/api/rules?status=ended')
      expect(ended.status).toBe(200)
      const endedPage = await bodyOf<RulePage>(ended)
      expect(endedPage.items.map((item) => item.id)).not.toContain(createdRuleId)
    })
  })

  describe('a stale preview', () => {
    let world: PayWorld
    let ann: FxEmployee

    const usWeekly = (name: string): RuleDraft =>
      draftOf({
        name,
        policies: [world.weekly.id],
        from: '2026-01-01',
        groups: inCountry('US'),
      })

    beforeAll(async () => {
      world = await payWorld('rules-stale')
      ann = await fx.employee(world.co, {
        fullName: 'Ann Stale',
        email: 'ann@rules-stale.test',
        versions: [{ validFrom: '2024-01-01', country: 'US' }],
      })
    })

    it('refuses a create whose preview no longer describes the database', async () => {
      const draft = usWeekly('Stale weekly')
      const preview = await previewOf(world.api, { draft })
      expect(preview.matchCount).toBe(1)

      // A fixture correction moves the employee's version rows after the preview was taken.
      await replaceEmployeeVersion(
        t.db,
        world.co,
        required(ann.versionIds[0], 'the employee version'),
        { positionLevel: 61 },
      )

      const rulesBefore = await countRules(t.db, world.co.companyId)
      const eventsBefore = await eventCount(world.co.companyId)
      const jobsBefore = await countJobsForCompany(t.db, world.co.companyId)

      const res = await world.api.create(draft, STALE)

      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('stale_preview')
      expect(await countRules(t.db, world.co.companyId)).toBe(rulesBefore)
      expect(await eventCount(world.co.companyId)).toBe(eventsBefore)
      expect(await countJobsForCompany(t.db, world.co.companyId)).toBe(jobsBefore)
      expect(await listRules(t.db, world.co.companyId)).toEqual([])
    })

    it('refuses the old fingerprint after a version correction through the API', async () => {
      const draft = usWeekly('Corrected weekly')
      const rulePreview = await previewOf(world.api, { draft })
      expect(rulePreview.matchCount).toBe(1)

      const current = await listCurrentVersionsForEmployee(t.db, world.co.companyId, ann.id)
      const version = required(current[0], 'the current employee version')
      const correction = {
        attributes: { positionLevel: 66 },
        validFrom: version.validFrom,
        mode: 'correction',
      }

      const previewRes = await world.hr(
        `/api/employees/${ann.id}/versions/preview`,
        postJson(correction),
      )
      expect(previewRes.status).toBe(200)
      const versionPreview = await bodyOf<VersionPreviewResponse>(previewRes)
      expect(VersionPreviewResponseSchema.safeParse(versionPreview).success).toBe(true)

      const writeRes = await world.hr(
        `/api/employees/${ann.id}/versions`,
        postJson({ ...correction, fingerprint: versionPreview.fingerprint }),
      )
      expect(writeRes.status).toBe(201)
      const written = await bodyOf<VersionWriteResponse>(writeRes)
      expect(VersionWriteResponseSchema.safeParse(written).success).toBe(true)

      const rulesBefore = await countRules(t.db, world.co.companyId)
      const res = await world.api.create(draft, rulePreview.fingerprint)

      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('stale_preview')
      expect(await countRules(t.db, world.co.companyId)).toBe(rulesBefore)
      expect(await ruleEventCount(world.co.companyId)).toBe(0)
      expect(await queuedRuleJobs(world.co.companyId)).toBe(0)
    })
  })

  describe('a rule that ties with another', () => {
    let world: PayWorld
    let ann: FxEmployee
    let ben: FxEmployee
    let biWeekly: FxRule

    const usWeekly = (priority?: number): RuleDraft =>
      draftOf({
        name: 'US weekly',
        policies: [world.weekly.id],
        from: '2026-01-01',
        groups: inCountry('US'),
        priority,
      })

    beforeAll(async () => {
      world = await payWorld('rules-ties')
      ann = await fx.employee(world.co, {
        fullName: 'Ann Tie',
        email: 'ann@rules-ties.test',
        versions: [{ validFrom: '2024-01-01', country: 'US' }],
      })
      ben = await fx.employee(world.co, {
        fullName: 'Ben Tie',
        email: 'ben@rules-ties.test',
        versions: [{ validFrom: '2024-01-01', country: 'GB' }],
      })
      biWeekly = await fx.rule(world.co, {
        name: 'US bi-weekly',
        validFrom: '2026-01-01',
        priority: null,
        policies: [world.biWeekly],
        include: [[['country', 'is', 'US']]],
      })
    })

    it('reports the tie in the preview and refuses the save', async () => {
      const preview = await previewOf(world.api, { draft: usWeekly() })

      expect(preview.matchCount).toBe(1)
      expect(preview.overlaps).toEqual([
        { ruleId: biWeekly.ruleId, ruleName: 'US bi-weekly', outcome: 'tie', count: 1 },
      ])

      const rulesBefore = await countRules(t.db, world.co.companyId)
      const res = await world.api.create(usWeekly(), preview.fingerprint)

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('priority_required')
      expect(problem.detail).toContain('US bi-weekly')
      expect(await countRules(t.db, world.co.companyId)).toBe(rulesBefore)
      expect(await ruleEventCount(world.co.companyId)).toBe(0)
    })

    it('wins the tie once the draft sets a priority', async () => {
      const preview = await previewOf(world.api, { draft: usWeekly(5) })

      expect(preview.overlaps).toEqual([
        { ruleId: biWeekly.ruleId, ruleName: 'US bi-weekly', outcome: 'wins', count: 1 },
      ])

      const res = await world.api.create(usWeekly(5), preview.fingerprint)
      expect(res.status).toBe(201)
      const created = await bodyOf<RuleWriteResponse>(res)
      expect((await getRuleById(t.db, world.co.companyId, created.ruleId))?.name).toBe('US weekly')
    })

    it('does not refuse a tie that matches nobody in common', async () => {
      // Same shape and priority as US bi-weekly, a different policy, but only GB employees match.
      const draft = draftOf({
        name: 'GB weekly',
        policies: [world.weekly.id],
        from: '2026-01-01',
        groups: inCountry('GB'),
      })
      const preview = await previewOf(world.api, { draft })

      expect(preview.overlaps).toEqual([])
      expect(preview.matchCount).toBe(1)
      expect(preview.changes).toEqual([
        {
          employeeId: ben.id,
          categoryId: world.pay.id,
          fromPolicyIds: [world.monthly.id],
          toPolicyIds: [world.weekly.id],
        },
      ])
      expect(preview.changes.some((change) => change.employeeId === ann.id)).toBe(false)

      const res = await world.api.create(draft, preview.fingerprint)
      expect(res.status).toBe(201)
    })
  })

  describe('a new version of a live rule', () => {
    let world: PayWorld
    let secondApi: ReturnType<typeof ruleApi>
    let ann: FxEmployee
    let ruleId: string

    const usWeekly = (input: { from: string; priority: number }): RuleDraft =>
      draftOf({
        name: 'US weekly',
        policies: [world.weekly.id],
        from: input.from,
        groups: inCountry('US'),
        priority: input.priority,
      })

    const jobsOfRule = async () =>
      (await listQueuedJobs(t.db, world.co.companyId)).filter(
        (job) => job.scopeKey === `rule:${ruleId}`,
      )

    beforeAll(async () => {
      world = await payWorld('rules-version')
      ann = await fx.employee(world.co, {
        fullName: 'Ann Version',
        email: 'ann@rules-version.test',
        versions: [{ validFrom: '2024-01-01', country: 'US' }],
      })

      const second = await fx.user(world.co, {
        email: 'hr-two@rules-version.test',
        role: 'hr_admin',
        password: 'pw-rules-two-123456',
      })
      secondApi = ruleApi(asUser(t.app, await signIn(t.app, second.email, second.password)))

      ruleId = (
        await fx.rule(world.co, {
          name: 'US weekly',
          validFrom: '2026-06-01',
          priority: null,
          policies: [world.weekly],
          include: [[['country', 'is', 'US']]],
        })
      ).ruleId
    })

    it('saves the version when expectedVersion matches and queues one job', async () => {
      const draft = usWeekly({ from: '2026-06-01', priority: 3 })
      const preview = await previewOf(world.api, { ruleId, draft })
      const res = await world.api.saveVersion(ruleId, draft, preview.fingerprint, 1)

      expect(res.status).toBe(201)
      const saved = await bodyOf<RuleWriteResponse>(res)
      expect(RuleWriteResponseSchema.safeParse(saved).success).toBe(true)
      expect(saved.ruleId).toBe(ruleId)

      const versions = await allVersionsOf(world.co.companyId, ruleId)
      expect(
        versions.map((row) => ({
          version: row.version,
          current: row.supersededAt === null,
          priority: row.priority,
          validFrom: row.validFrom,
          validTo: row.validTo,
        })),
      ).toEqual([
        { version: 1, current: false, priority: null, validFrom: '2026-06-01', validTo: null },
        { version: 2, current: true, priority: 3, validFrom: '2026-06-01', validTo: null },
      ])
      expect(saved.versionId).toBe(versions[1]?.id)

      const jobs = await jobsOfRule()
      expect(jobs).toHaveLength(1)
      expect(required(jobs[0], 'the rule job').scope).toEqual({
        type: 'rule',
        ruleId,
        from: '2026-06-01',
      })

      const detail = await bodyOf<RuleDetail>(await world.api.detail(ruleId))
      expect(detail.latestVersion).toBe(2)
      expect(detail.versions).toHaveLength(1)
      expect(detail.versions[0]).toMatchObject({
        version: 2,
        priority: 3,
        validFrom: '2026-06-01',
      })
    })

    it('refuses a stale expectedVersion, then merges the next save into one job', async () => {
      const same = usWeekly({ from: '2026-06-01', priority: 3 })
      const samePreview = await previewOf(secondApi, { ruleId, draft: same })
      const conflict = await secondApi.saveVersion(ruleId, same, samePreview.fingerprint, 1)

      expect(conflict.status).toBe(409)
      expect((await problemOf(conflict)).code).toBe('version_conflict')
      expect(await allVersionsOf(world.co.companyId, ruleId)).toHaveLength(2)

      const recorded = await listEventsForEntity(t.db, world.co.companyId, 'rule', ruleId)
      expect(recorded.map((event) => event.action)).toEqual(['rule.version_saved'])

      const later = usWeekly({ from: '2026-03-01', priority: 4 })
      const laterPreview = await previewOf(secondApi, { ruleId, draft: later })
      const saved = await secondApi.saveVersion(ruleId, later, laterPreview.fingerprint, 2)
      expect(saved.status).toBe(201)

      const jobs = await jobsOfRule()
      expect(jobs).toHaveLength(1)
      expect(required(jobs[0], 'the merged rule job').scope).toEqual({
        type: 'rule',
        ruleId,
        from: '2026-03-01',
      })

      const repeat = await secondApi.saveVersion(ruleId, later, laterPreview.fingerprint, 2)
      expect(repeat.status).toBe(409)
      expect((await problemOf(repeat)).code).toBe('version_conflict')
    })

    it('recomputes the saved rule into stored assignments for the US employee', async () => {
      // The app's pinned clock dates jobs with the real instant; move the worker clock up to it.
      const workerClock = createTestClock()
      workerClock.set(new Date())
      const recompute = createTestRecompute(t.db, workerClock)
      expect(await recompute.drain()).toBeGreaterThan(0)

      const assignments = await listAssignmentsForCompany(t.db, world.co.companyId)
      const covering = assignments.filter(
        (row) =>
          row.employeeId === ann.id &&
          row.categoryId === world.pay.id &&
          inRange(TODAY, row.validFrom, row.validTo),
      )
      expect(covering.map((row) => ({ policyId: row.policyId, source: row.source }))).toEqual([
        { policyId: world.weekly.id, source: 'rule' },
      ])
    })
  })

  describe('a rule over time', () => {
    let world: PayWorld
    let ann: FxEmployee
    let benefits: CategoryRef
    let basic: PolicyRef
    let plus: PolicyRef
    let legacy: FxRule
    let plusRule: FxRule
    let finishedRule: FxRule

    beforeAll(async () => {
      world = await payWorld('rules-plan')
      ann = await fx.employee(world.co, {
        fullName: 'Ann Plan',
        email: 'ann@rules-plan.test',
        versions: [{ validFrom: '2024-01-01', country: 'US' }],
      })

      benefits = await fx.category(world.co, { key: 'benefits', cardinality: 'one' })
      basic = await fx.policy(world.co, benefits, 'Basic')
      await fx.categoryDefault(world.co, benefits, basic, { validFrom: '2020-01-01' })
      plus = await fx.policy(world.co, benefits, 'Plus')

      legacy = await fx.rule(world.co, {
        name: 'Legacy weekly',
        validFrom: '2020-01-01',
        priority: 2,
        policies: [world.weekly],
        include: [[['country', 'is', 'US']]],
      })
      plusRule = await fx.rule(world.co, {
        name: 'Plus for the US',
        validFrom: '2020-01-01',
        priority: null,
        policies: [plus],
        include: [[['country', 'is', 'US']]],
      })
      finishedRule = await fx.rule(world.co, {
        name: 'Finished perk',
        validFrom: '2020-01-01',
        validTo: '2024-01-01',
        priority: null,
        policies: [plus],
        include: [[['country', 'is', 'US']]],
      })
    })

    it('cuts a new version into the middle of an open one', async () => {
      const draft = draftOf({
        name: 'Legacy weekly',
        policies: [world.weekly.id],
        from: '2026-03-01',
        to: '2026-06-01',
        groups: inCountry('US'),
      })
      const preview = await previewOf(world.api, { ruleId: legacy.ruleId, draft })
      const res = await world.api.saveVersion(legacy.ruleId, draft, preview.fingerprint, 1)

      expect(res.status).toBe(201)
      const saved = await bodyOf<RuleWriteResponse>(res)

      const current = await listCurrentVersionsForRule(t.db, world.co.companyId, legacy.ruleId)
      expect(
        current.map((row) => ({
          version: row.version,
          validFrom: row.validFrom,
          validTo: row.validTo,
        })),
      ).toEqual([
        { version: 2, validFrom: '2020-01-01', validTo: '2026-03-01' },
        { version: 4, validFrom: '2026-03-01', validTo: '2026-06-01' },
        { version: 3, validFrom: '2026-06-01', validTo: null },
      ])
      expect(saved.versionId).toBe(current[1]?.id)

      const detail = await bodyOf<RuleDetail>(await world.api.detail(legacy.ruleId))
      expect(detail.latestVersion).toBe(4)

      // The head and the tail keep the old version's content; the saved draft has its own.
      const head = required(current[0], 'the head piece')
      const draftRow = required(current[1], 'the saved draft')
      const tail = required(current[2], 'the tail piece')
      for (const piece of [head, tail]) {
        expect(piece.priority).toBe(2)
        expect(await groupsOf(world.co.companyId, piece.id)).toEqual(inCountry('US'))
        expect(
          (await listPoliciesForRuleVersion(t.db, world.co.companyId, piece.id)).map(
            (row) => row.policyId,
          ),
        ).toEqual([world.weekly.id])
      }
      expect(draftRow.priority).toBeNull()
      expect(await groupsOf(world.co.companyId, draftRow.id)).toEqual(inCountry('US'))

      const jobs = (await listQueuedJobs(t.db, world.co.companyId)).filter(
        (job) => job.scopeKey === `rule:${legacy.ruleId}`,
      )
      expect(jobs).toHaveLength(1)
      expect(required(jobs[0], 'the rule job').scope).toEqual({
        type: 'rule',
        ruleId: legacy.ruleId,
        from: '2026-03-01',
      })
    })

    it('previews and creates a rule that starts in the future', async () => {
      const draft = draftOf({
        name: 'Future weekly',
        policies: [world.weekly.id],
        from: '2027-01-01',
        groups: inCountry('US'),
      })
      const preview = await previewOf(world.api, { draft })

      expect(preview.evaluatedOn).toBe('2027-01-01')
      expect(preview.matchCount).toBe(1)
      expect(preview.warnings).toEqual(['Applies from 2027-01-01; nothing changes today.'])

      const res = await world.api.create(draft, preview.fingerprint)
      expect(res.status).toBe(201)
      const created = await bodyOf<RuleWriteResponse>(res)

      const jobs = (await listQueuedJobs(t.db, world.co.companyId)).filter(
        (job) => job.scopeKey === `rule:${created.ruleId}`,
      )
      expect(jobs).toHaveLength(1)
      expect(required(jobs[0], 'the rule job').scope).toEqual({
        type: 'rule',
        ruleId: created.ruleId,
        from: TODAY,
      })
    })

    it('refuses drafts that break the field catalogue or the reference data', async () => {
      const gteCountry = await world.api.preview({
        draft: draftOf({
          name: 'Bad operator',
          policies: [world.weekly.id],
          from: '2026-01-01',
          groups: [
            {
              kind: 'include',
              conditions: [{ field: 'country', operator: 'gte', values: ['US'] }],
            },
          ],
        }),
      })
      expect(gteCountry.status).toBe(422)
      const operatorProblem = await problemOf(gteCountry)
      expect(operatorProblem.code).toBe('invalid_rule')
      expect(operatorProblem.errors?.length).toBeGreaterThan(0)
      expect(
        operatorProblem.errors?.some((error) => error.path.startsWith('body.draft.groups')),
      ).toBe(true)

      const unknownDepartment = await world.api.preview({
        draft: draftOf({
          name: 'Unknown department',
          policies: [world.weekly.id],
          from: '2026-01-01',
          groups: [
            {
              kind: 'include',
              conditions: [{ field: 'department_id', operator: 'is', values: [uuidv7()] }],
            },
          ],
        }),
      })
      expect(unknownDepartment.status).toBe(422)
      const departmentProblem = await problemOf(unknownDepartment)
      expect(departmentProblem.code).toBe('invalid_rule')
      expect(
        departmentProblem.errors?.some((error) => error.message.includes('department_id')),
      ).toBe(true)

      const emptyExclude = await world.api.preview({
        draft: draftOf({
          name: 'Empty exclude',
          policies: [world.weekly.id],
          from: '2026-01-01',
          groups: [
            { kind: 'include', conditions: [{ field: 'country', operator: 'is', values: ['US'] }] },
            { kind: 'exclude', conditions: [] },
          ],
        }),
      })
      expect(emptyExclude.status).toBe(422)
      expect((await problemOf(emptyExclude)).code).toBe('invalid_rule')

      const twoOfOne = await world.api.preview({
        draft: draftOf({
          name: 'Two pay policies',
          policies: [world.weekly.id, world.monthly.id],
          from: '2026-01-01',
          groups: inCountry('US'),
        }),
      })
      expect(twoOfOne.status).toBe(422)
      expect((await problemOf(twoOfOne)).code).toBe('two_policies_one_category')

      const inverted = await world.api.preview({
        draft: draftOf({
          name: 'Ends before it starts',
          policies: [world.weekly.id],
          from: '2026-06-01',
          to: '2026-01-01',
          groups: inCountry('US'),
        }),
      })
      expect(inverted.status).toBe(422)
      expect((await problemOf(inverted)).code).toBe('validation_error')

      const unknownField = await world.api.preview({
        draft: draftOf({
          name: 'Unknown body field',
          policies: [world.weekly.id],
          from: '2026-01-01',
          groups: inCountry('US'),
        }),
        approve: true,
      })
      expect(unknownField.status).toBe(422)
      expect((await problemOf(unknownField)).code).toBe('validation_error')

      const unknownRule = await world.api.preview({
        ruleId: uuidv7(),
        draft: draftOf({
          name: 'Unknown rule',
          policies: [world.weekly.id],
          from: '2026-01-01',
          groups: inCountry('US'),
        }),
      })
      expect(unknownRule.status).toBe(422)
      expect((await problemOf(unknownRule)).code).toBe('unknown_reference')
    })

    it('ends a rule and falls back to the category default', async () => {
      const preview = await previewOf(world.api, {
        ruleId: plusRule.ruleId,
        end: { validTo: '2026-12-31' },
      })

      expect(preview.evaluatedOn).toBe('2026-12-31')
      expect(preview.changes).toEqual([
        {
          employeeId: ann.id,
          categoryId: benefits.id,
          fromPolicyIds: [plus.id],
          toPolicyIds: [basic.id],
        },
      ])
      expect(preview.warnings).toEqual(['Applies from 2026-12-31; nothing changes today.'])

      const res = await world.api.endRule(plusRule.ruleId, '2026-12-31', preview.fingerprint)
      expect(res.status).toBe(200)
      const ended = await bodyOf<EndRuleResponse>(res)
      expect(EndRuleResponseSchema.safeParse(ended).success).toBe(true)

      const current = await listCurrentVersionsForRule(t.db, world.co.companyId, plusRule.ruleId)
      expect(current).toHaveLength(1)
      expect(current[0]?.validTo).toBe('2026-12-31')
      expect(ended.versionId).toBe(current[0]?.id)

      const jobs = (await listQueuedJobs(t.db, world.co.companyId)).filter(
        (job) => job.scopeKey === `rule:${plusRule.ruleId}`,
      )
      expect(jobs).toHaveLength(1)
      expect(required(jobs[0], 'the rule job').scope).toEqual({
        type: 'rule',
        ruleId: plusRule.ruleId,
        from: TODAY,
      })
      expect(jobs[0]?.id).toBe(ended.jobId)

      const recorded = await listEventsForEntity(t.db, world.co.companyId, 'rule', plusRule.ruleId)
      expect(recorded.map((event) => event.action)).toEqual(['rule.ended'])

      const repeat = await world.api.endRule(plusRule.ruleId, '2026-12-31', preview.fingerprint)
      expect(repeat.status).toBe(409)
      expect((await problemOf(repeat)).code).toBe('stale_preview')

      const tooLate = await world.api.preview({
        ruleId: finishedRule.ruleId,
        end: { validTo: '2026-12-31' },
      })
      expect(tooLate.status).toBe(422)
      expect((await problemOf(tooLate)).code).toBe('nothing_to_end')
    })

    it('lists current versions, and superseded ones on request', async () => {
      const currentRes = await world.api.versions(legacy.ruleId)
      expect(currentRes.status).toBe(200)
      const current = await bodyOf<RuleVersionList>(currentRes)
      expect(current.items.map((version) => version.version)).toEqual([2, 3, 4])
      expect(current.items.every((version) => version.supersededAt === null)).toBe(true)

      const allRes = await world.api.versions(legacy.ruleId, true)
      expect(allRes.status).toBe(200)
      const all = await bodyOf<RuleVersionList>(allRes)
      expect(all.items.map((version) => version.version)).toEqual([1, 2, 3, 4])
      expect(
        all.items.filter((version) => version.supersededAt !== null).map((v) => v.version),
      ).toEqual([1])
    })

    it('answers 404 for a rule that is not in the company', async () => {
      const unknown = uuidv7()

      expect((await world.api.detail(unknown)).status).toBe(404)
      expect((await world.api.versions(unknown)).status).toBe(404)
      expect((await world.api.endRule(unknown, '2026-12-31', STALE)).status).toBe(404)
    })
  })

  describe('access', () => {
    let other: PayWorld
    let employeeApi: ReturnType<typeof ruleApi>

    beforeAll(async () => {
      other = await payWorld('rules-other')
      const employeeUser: FxUser = await fx.user(other.co, {
        email: 'employee@rules-other.test',
        role: 'employee',
        password: 'pw-rules-emp-123456',
      })
      employeeApi = ruleApi(
        asUser(t.app, await signIn(t.app, employeeUser.email, employeeUser.password)),
      )
    })

    it('refuses anonymous callers and employee roles', async () => {
      const draft = draftOf({
        name: 'US weekly',
        policies: [other.weekly.id],
        from: '2026-01-01',
        groups: inCountry('US'),
      })

      const anonymous = await t.app.request('/api/rules/preview', postJson({ draft }))
      expect(anonymous.status).toBe(401)

      const asEmployee = await employeeApi.preview({ draft })
      expect(asEmployee.status).toBe(403)
    })

    it('hides another company’s rule behind a 404', async () => {
      const detail = await other.api.detail(createdRuleId)
      expect(detail.status).toBe(404)

      const draft = draftOf({
        name: 'US weekly',
        policies: [other.weekly.id],
        from: '2026-01-01',
        groups: inCountry('US'),
      })
      const versions = await other.api.saveVersion(createdRuleId, draft, STALE, 1)
      expect(versions.status).toBe(404)
      expect((await problemOf(versions)).code).toBe('not_found')
    })
  })
})

describe('seed preview', () => {
  let t: TestApp
  let api: ReturnType<typeof ruleApi>
  let slack: string
  let remoteEmployees: number

  beforeAll(async () => {
    t = await createTestApp()
    await seed({
      db: t.db,
      clock: t.clock,
      logger: createSilentLogger(),
      auth: t.auth,
    })

    api = ruleApi(asUser(t.app, await signIn(t.app, 'hr@acme.test', SEED_PASSWORD)))

    const category = await getCategoryByKey(t.db, SEED_COMPANY_ID, 'app_access')
    if (category === undefined) throw new Error('the seed has no app_access category')
    const policies = await listLivePoliciesForCategory(t.db, SEED_COMPANY_ID, category.id)
    const policy = policies.find((row) => row.name === 'Slack')
    if (policy === undefined) throw new Error('the seed has no Slack policy')
    slack = policy.id

    // Counted straight from the database, so the expectation never depends on the route.
    const employees = await listEmployees(t.db, SEED_COMPANY_ID)
    const versions = await listCurrentVersionsForEmployees(
      t.db,
      SEED_COMPANY_ID,
      employees.map((employee) => employee.id),
    )
    remoteEmployees = new Set(
      versions
        .filter((row) => inRange(TODAY, row.validFrom, row.validTo) && row.workMode === 'remote')
        .map((row) => row.employeeId),
    ).size
  })

  afterAll(async () => {
    await t.close()
  })

  it('counts the seeded employees a remote-work rule would reach', async () => {
    expect(remoteEmployees).toBeGreaterThan(0)

    const preview = await previewOf(api, {
      draft: draftOf({
        name: 'Remote stipend',
        policies: [slack],
        from: TODAY,
        groups: [
          {
            kind: 'include',
            conditions: [{ field: 'work_mode', operator: 'is', values: ['remote'] }],
          },
        ],
      }),
    })

    expect(preview.evaluatedOn).toBe(TODAY)
    expect(preview.matchCount).toBe(remoteEmployees)
    expect(preview.warnings).toEqual([])
  })
})
