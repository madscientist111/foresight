import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/db/client.js'
import { supersedeCategoryDefaults } from '../../src/db/queries/category_defaults.queries.js'
import { supersedeOverrides } from '../../src/db/queries/overrides.queries.js'
import {
  getRecomputeJobById,
  listBatchesOfJob,
} from '../../src/db/queries/recompute_jobs.queries.js'
import { supersedeRuleVersions } from '../../src/db/queries/rule_versions.queries.js'
import { createFixtures, type Fixtures } from '../fixtures/index.js'
import { createTestDb } from '../helpers/db.js'
import {
  TODAY,
  changeOutline,
  createTestClock,
  createTestRecompute,
  expectNoRowAfterToday,
  expectRepeatWritesNothing,
  replaceEmployeeVersion,
  rowsOf,
  snapshot,
  sortedIds,
} from './helpers.js'

describe('recompute worker', () => {
  let handle: DbHandle
  let fx: Fixtures

  beforeAll(async () => {
    handle = await createTestDb()
    fx = createFixtures(handle.db)
  })

  afterAll(async () => {
    await handle.close()
  })

  it('C6: an employees job writes rows and change rows once; running it again writes nothing', async () => {
    const co = await fx.company()
    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const biweekly = await fx.policy(co, pay, 'Bi-weekly')
    const semi = await fx.policy(co, pay, 'Semi-monthly')
    await fx.categoryDefault(co, pay, biweekly, { validFrom: '2020-01-01' })
    await fx.rule(co, {
      name: 'California semi-monthly',
      validFrom: '2020-01-01',
      priority: null,
      policies: [semi],
      include: [[['state', 'is', 'CA']]],
    })
    const alice = await fx.employee(co, {
      fullName: 'Alice',
      versions: [{ validFrom: '2024-01-01', state: 'CA' }],
    })
    const bob = await fx.employee(co, {
      fullName: 'Bob',
      versions: [{ validFrom: '2025-03-01', state: 'TX' }],
    })
    const clock = createTestClock()
    const recompute = createTestRecompute(handle.db, clock)
    const scope = { type: 'employees', ids: [alice.id, bob.id], from: '2024-01-01' } as const
    const job = await fx.job(co, scope)

    expect(await recompute.drain()).toBe(1)

    const { rows, changes } = await snapshot(handle.db, co.companyId)
    expect(rowsOf(rows, alice.id)).toEqual([
      {
        employeeId: alice.id,
        categoryId: pay.id,
        policyId: semi.id,
        source: 'rule',
        validFrom: '2024-01-01',
        validTo: null,
      },
    ])
    expect(rowsOf(rows, bob.id)).toEqual([
      {
        employeeId: bob.id,
        categoryId: pay.id,
        policyId: biweekly.id,
        source: 'default',
        validFrom: '2025-03-01',
        validTo: null,
      },
    ])
    expect(rows.every((row) => row.single && row.jobId === job.id)).toBe(true)
    expect(changeOutline(changes)).toEqual(
      expect.arrayContaining([
        {
          employeeId: alice.id,
          categoryId: pay.id,
          effectiveDate: '2024-01-01',
          before: [],
          after: [semi.id],
        },
        {
          employeeId: bob.id,
          categoryId: pay.id,
          effectiveDate: '2025-03-01',
          before: [],
          after: [biweekly.id],
        },
      ]),
    )
    expect(changes).toHaveLength(2)
    expect(changes.every((change) => change.jobId === job.id)).toBe(true)
    expect((await getRecomputeJobById(handle.db, co.companyId, job.id))?.status).toBe('done')
    expectNoRowAfterToday(rows)

    await expectRepeatWritesNothing(handle.db, fx, co, scope, recompute)
  })

  it('stores the decision of today as the reason of an open row', async () => {
    const co = await fx.company()
    const vacation = await fx.category(co, { key: 'vacation', cardinality: 'one' })
    const fifteen = await fx.policy(co, vacation, '15 days')
    await fx.rule(co, {
      name: 'Everyone 15 days',
      validFrom: '2020-01-01',
      priority: null,
      policies: [fifteen],
      include: [[['tenure_months', 'gte', 0]]],
    })
    const sam = await fx.employee(co, {
      fullName: 'Sam',
      versions: [{ validFrom: '2024-12-07' }],
    })
    const recompute = createTestRecompute(handle.db, createTestClock())
    await fx.job(co, { type: 'employees', ids: [sam.id], from: '2024-12-07' })

    await recompute.drain()

    const { rows } = await snapshot(handle.db, co.companyId)
    const [open] = rows
    if (open === undefined) throw new Error('no stored row')
    expect(open.validTo).toBeNull()
    const reason = open.reason as { candidates: { checks: { actual: unknown }[] }[] }
    // Hired 2024-12-07, today 2026-12-06: 23 full months, not the 0 of the hire date.
    expect(reason.candidates[0]?.checks[0]?.actual).toBe(23)
  })

  it('C2: a backdated correction from 1 Jul rewrites rows from 1 Jul and leaves earlier rows alone', async () => {
    const co = await fx.company()
    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const monthly = await fx.policy(co, pay, 'Monthly')
    const biweekly = await fx.policy(co, pay, 'Bi-weekly')
    const semi = await fx.policy(co, pay, 'Semi-monthly')
    await fx.categoryDefault(co, pay, monthly, { validFrom: '2020-01-01' })
    await fx.rule(co, {
      name: 'US bi-weekly',
      validFrom: '2020-01-01',
      priority: 10,
      policies: [biweekly],
      include: [[['country', 'is', 'US']]],
    })
    await fx.rule(co, {
      name: 'California semi-monthly',
      validFrom: '2020-01-01',
      priority: null,
      policies: [semi],
      include: [
        [
          ['country', 'is', 'US'],
          ['state', 'is', 'CA'],
        ],
      ],
    })
    const priya = await fx.employee(co, {
      fullName: 'Priya',
      versions: [
        { validFrom: '2023-03-01', country: 'GB', state: null },
        { validFrom: '2024-06-01', country: 'US', state: 'CA' },
        { validFrom: '2026-07-01', state: 'TX' },
      ],
    })
    const recompute = createTestRecompute(handle.db, createTestClock())
    await fx.job(co, { type: 'employees', ids: [priya.id], from: '2023-03-01' })
    await recompute.drain()

    const before = await snapshot(handle.db, co.companyId)
    expect(
      rowsOf(before.rows, priya.id).map((row) => [row.policyId, row.validFrom, row.validTo]),
    ).toEqual([
      [monthly.id, '2023-03-01', '2024-06-01'],
      [semi.id, '2024-06-01', '2026-07-01'],
      [biweekly.id, '2026-07-01', null],
    ])

    // HR corrects the TX version: Priya really stayed in CA.
    const txVersion = priya.versionIds[2]
    if (txVersion === undefined) throw new Error('no TX version')
    await replaceEmployeeVersion(handle.db, co, txVersion, { state: 'CA' })
    const scope = { type: 'employees', ids: [priya.id], from: '2026-07-01' } as const
    await fx.job(co, scope)
    await recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    expect(
      rowsOf(after.rows, priya.id).map((row) => [row.policyId, row.validFrom, row.validTo]),
    ).toEqual([
      [monthly.id, '2023-03-01', '2024-06-01'],
      [semi.id, '2024-06-01', null],
    ])
    const monthlyBefore = before.rows.find((row) => row.policyId === monthly.id)
    const monthlyAfter = after.rows.find((row) => row.policyId === monthly.id)
    expect(monthlyAfter).toEqual(monthlyBefore)
    const semiBefore = before.rows.find((row) => row.policyId === semi.id)
    const semiAfter = after.rows.find((row) => row.policyId === semi.id)
    expect(semiAfter?.id).toBe(semiBefore?.id)
    expect(changeOutline(after.changes.slice(before.changes.length))).toEqual([
      {
        employeeId: priya.id,
        categoryId: pay.id,
        effectiveDate: '2026-07-01',
        before: [biweekly.id],
        after: [semi.id],
      },
    ])

    await expectRepeatWritesNothing(handle.db, fx, co, scope, recompute)
  })

  it("C3: Dana leaves; Dana's rows close and Ana loses the manager training from that date", async () => {
    const co = await fx.company()
    const trainings = await fx.category(co, { key: 'trainings', cardinality: 'many' })
    const security = await fx.policy(co, trainings, 'Security basics')
    const managerTraining = await fx.policy(co, trainings, 'Manager training')
    await fx.rule(co, {
      name: 'Everyone security',
      validFrom: '2020-01-01',
      priority: null,
      policies: [security],
      include: [[]],
    })
    await fx.rule(co, {
      name: 'Managers',
      validFrom: '2020-01-01',
      priority: null,
      policies: [managerTraining],
      include: [[['manages_anyone', 'is', true]]],
    })
    const ana = await fx.employee(co, { fullName: 'Ana', versions: [{ validFrom: '2022-01-01' }] })
    const dana = await fx.employee(co, {
      fullName: 'Dana',
      versions: [{ validFrom: '2025-02-03', managerId: ana.id }],
    })
    const recompute = createTestRecompute(handle.db, createTestClock())
    await fx.job(co, { type: 'employees', ids: [ana.id, dana.id], from: '2022-01-01' })
    await recompute.drain()

    const before = await snapshot(handle.db, co.companyId)
    expect(
      rowsOf(before.rows, ana.id).map((row) => [row.policyId, row.validFrom, row.validTo]),
    ).toEqual(
      expect.arrayContaining([
        [security.id, '2022-01-01', null],
        [managerTraining.id, '2025-02-03', null],
      ]),
    )

    // Offboard Dana: last day 2026-11-30, so her version ends (exclusive) on 2026-12-01.
    const danaVersion = dana.versionIds[0]
    if (danaVersion === undefined) throw new Error('no Dana version')
    await replaceEmployeeVersion(handle.db, co, danaVersion, { validTo: '2026-12-01' })
    const danaScope = { type: 'employees', ids: [dana.id], from: '2026-12-01' } as const
    const anaScope = { type: 'employees', ids: [ana.id], from: '2026-12-01' } as const
    await fx.job(co, danaScope)
    await fx.job(co, anaScope)
    expect(await recompute.drain()).toBe(2)

    const after = await snapshot(handle.db, co.companyId)
    expect(rowsOf(after.rows, dana.id)).toEqual([
      {
        employeeId: dana.id,
        categoryId: trainings.id,
        policyId: security.id,
        source: 'rule',
        validFrom: '2025-02-03',
        validTo: '2026-12-01',
      },
    ])
    expect(
      rowsOf(after.rows, ana.id).map((row) => [row.policyId, row.validFrom, row.validTo]),
    ).toEqual(
      expect.arrayContaining([
        [security.id, '2022-01-01', null],
        [managerTraining.id, '2025-02-03', '2026-12-01'],
      ]),
    )
    expect(after.rows.filter((row) => row.employeeId === ana.id)).toHaveLength(2)
    // Ana's security row keeps its id and range; only its reason (the whole category decision, which
    // no longer lists the manager rule) may be refreshed in place.
    const anaSecurity = (rows: typeof after.rows) => {
      const found = rows.find((row) => row.employeeId === ana.id && row.policyId === security.id)
      return found && { id: found.id, validFrom: found.validFrom, validTo: found.validTo }
    }
    expect(anaSecurity(after.rows)).toEqual(anaSecurity(before.rows))

    const newChanges = changeOutline(after.changes.slice(before.changes.length))
    expect(newChanges).toEqual(
      expect.arrayContaining([
        {
          employeeId: dana.id,
          categoryId: trainings.id,
          effectiveDate: '2026-12-01',
          before: [security.id],
          after: [],
        },
        {
          employeeId: ana.id,
          categoryId: trainings.id,
          effectiveDate: '2026-12-01',
          before: sortedIds(security.id, managerTraining.id),
          after: [security.id],
        },
      ]),
    )
    expect(newChanges).toHaveLength(2)

    await expectRepeatWritesNothing(handle.db, fx, co, danaScope, recompute)
    await expectRepeatWritesNothing(handle.db, fx, co, anaScope, recompute)
  })

  it('C4: a rule version starting 2027-01-01 saved in December writes nothing and no row starts after today', async () => {
    const co = await fx.company()
    const vacation = await fx.category(co, { key: 'vacation', cardinality: 'one' })
    const fifteen = await fx.policy(co, vacation, '15 days')
    const twenty = await fx.policy(co, vacation, '20 days')
    await fx.rule(co, {
      name: 'Everyone 15 days',
      validFrom: '2020-01-01',
      priority: null,
      policies: [fifteen],
      include: [[]],
    })
    const sam = await fx.employee(co, { fullName: 'Sam', versions: [{ validFrom: '2024-12-07' }] })
    const recompute = createTestRecompute(handle.db, createTestClock())
    await fx.job(co, { type: 'employees', ids: [sam.id], from: '2024-12-07' })
    await recompute.drain()
    const before = await snapshot(handle.db, co.companyId)

    const { ruleId } = await fx.rule(co, {
      name: 'New year 20 days',
      validFrom: '2027-01-01',
      priority: 1,
      policies: [twenty],
      include: [[]],
    })
    // The write route sends from = min(changedFrom, today); the worker clamps either way.
    const job = await fx.job(co, { type: 'rule', ruleId, from: '2027-01-01' })
    await recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    expect(after.rows).toEqual(before.rows)
    expect(after.changes).toEqual(before.changes)
    expectNoRowAfterToday(after.rows)
    expect((await getRecomputeJobById(handle.db, co.companyId, job.id))?.status).toBe('done')
    const batches = await listBatchesOfJob(handle.db, co.companyId, job.id)
    expect(batches.every((batch) => batch.status === 'done')).toBe(true)
  })

  it('C5: a pin shortened to end today stops applying today and the rule row starts today', async () => {
    const co = await fx.company()
    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const biweekly = await fx.policy(co, pay, 'Bi-weekly')
    const monthly = await fx.policy(co, pay, 'Monthly')
    await fx.rule(co, {
      name: 'Texas bi-weekly',
      validFrom: '2020-01-01',
      priority: null,
      policies: [biweekly],
      include: [[['state', 'is', 'TX']]],
    })
    const sam = await fx.employee(co, {
      fullName: 'Sam',
      versions: [{ validFrom: '2024-12-07', state: 'TX' }],
    })
    const pinId = await fx.override(co, {
      employeeId: sam.id,
      policyId: monthly.id,
      kind: 'pin',
      validFrom: '2025-06-01',
      reason: 'Agreed at hire',
    })
    const recompute = createTestRecompute(handle.db, createTestClock())
    await fx.job(co, { type: 'employees', ids: [sam.id], from: '2024-12-07' })
    await recompute.drain()
    const before = await snapshot(handle.db, co.companyId)
    expect(
      rowsOf(before.rows, sam.id).map((row) => [
        row.policyId,
        row.source,
        row.validFrom,
        row.validTo,
      ]),
    ).toEqual([
      [biweekly.id, 'rule', '2024-12-07', '2025-06-01'],
      [monthly.id, 'override', '2025-06-01', null],
    ])

    await supersedeOverrides(handle.db, co.companyId, [pinId], clockInstant())
    await fx.override(co, {
      employeeId: sam.id,
      policyId: monthly.id,
      kind: 'pin',
      validFrom: '2025-06-01',
      validTo: TODAY,
      reason: 'Agreed at hire',
    })
    const scope = { type: 'employees', ids: [sam.id], from: TODAY } as const
    await fx.job(co, scope)
    await recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    expect(
      rowsOf(after.rows, sam.id).map((row) => [
        row.policyId,
        row.source,
        row.validFrom,
        row.validTo,
      ]),
    ).toEqual([
      [biweekly.id, 'rule', '2024-12-07', '2025-06-01'],
      [monthly.id, 'override', '2025-06-01', TODAY],
      [biweekly.id, 'rule', TODAY, null],
    ])
    expect(after.rows[0]).toEqual(before.rows[0])
    expect(changeOutline(after.changes.slice(before.changes.length))).toEqual([
      {
        employeeId: sam.id,
        categoryId: pay.id,
        effectiveDate: TODAY,
        before: [monthly.id],
        after: [biweekly.id],
      },
    ])
    expectNoRowAfterToday(after.rows)

    await expectRepeatWritesNothing(handle.db, fx, co, scope, recompute)
  })

  it('C7: a category default changed from 1 Mar splits into a batch and moves the people on it', async () => {
    const co = await fx.company()
    const holiday = await fx.category(co, { key: 'holiday_calendar', cardinality: 'one' })
    const oldCalendar = await fx.policy(co, holiday, 'Old calendar')
    const newCalendar = await fx.policy(co, holiday, 'New calendar')
    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const biweekly = await fx.policy(co, pay, 'Bi-weekly')
    const defaultId = await fx.categoryDefault(co, holiday, oldCalendar, {
      validFrom: '2020-01-01',
    })
    await fx.rule(co, {
      name: 'Everyone bi-weekly',
      validFrom: '2020-01-01',
      priority: null,
      policies: [biweekly],
      include: [[]],
    })
    const first = await fx.employee(co, {
      fullName: 'First',
      versions: [{ validFrom: '2024-01-01' }],
    })
    const second = await fx.employee(co, {
      fullName: 'Second',
      versions: [{ validFrom: '2025-01-01' }],
    })
    const recompute = createTestRecompute(handle.db, createTestClock())
    await fx.job(co, { type: 'employees', ids: [first.id, second.id], from: '2024-01-01' })
    await recompute.drain()
    const before = await snapshot(handle.db, co.companyId)

    await supersedeCategoryDefaults(handle.db, co.companyId, [defaultId], clockInstant())
    await fx.categoryDefault(co, holiday, oldCalendar, {
      validFrom: '2020-01-01',
      validTo: '2026-03-01',
    })
    await fx.categoryDefault(co, holiday, newCalendar, { validFrom: '2026-03-01' })
    const scope = { type: 'cat', categoryId: holiday.id, from: '2026-03-01' } as const
    const job = await fx.job(co, scope)

    expect(await recompute.runOne('test-worker')).toBe(true)
    expect((await getRecomputeJobById(handle.db, co.companyId, job.id))?.status).toBe('done')
    const batches = await listBatchesOfJob(handle.db, co.companyId, job.id)
    expect(batches).toHaveLength(1)
    expect(batches[0]?.scope).toEqual({
      type: 'employees',
      ids: sortedIds(first.id, second.id),
      from: '2026-03-01',
    })
    expect(batches[0]?.scopeKey).toBeNull()
    expect(batches[0]?.status).toBe('queued')

    await recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    for (const person of [first, second]) {
      const holidayRows = rowsOf(after.rows, person.id).filter(
        (row) => row.categoryId === holiday.id,
      )
      expect(holidayRows.map((row) => [row.policyId, row.source, row.validTo])).toEqual([
        [oldCalendar.id, 'default', '2026-03-01'],
        [newCalendar.id, 'default', null],
      ])
      expect(holidayRows[1]?.validFrom).toBe('2026-03-01')
    }
    // Pay rows (started before 1 Mar, unaffected) are byte-for-byte the same.
    const payRows = (rows: typeof after.rows) => rows.filter((row) => row.categoryId === pay.id)
    expect(payRows(after.rows)).toEqual(payRows(before.rows))
    const newChanges = changeOutline(after.changes.slice(before.changes.length))
    expect(newChanges).toEqual(
      expect.arrayContaining(
        [first, second].map((person) => ({
          employeeId: person.id,
          categoryId: holiday.id,
          effectiveDate: '2026-03-01',
          before: [oldCalendar.id],
          after: [newCalendar.id],
        })),
      ),
    )
    expect(newChanges).toHaveLength(2)

    await expectRepeatWritesNothing(handle.db, fx, co, scope, recompute)
  })

  it('splits a cat job over five employees into batches of the injected size', async () => {
    const co = await fx.company()
    const holiday = await fx.category(co, { key: 'holiday_calendar', cardinality: 'one' })
    const calendar = await fx.policy(co, holiday, 'Calendar')
    await fx.categoryDefault(co, holiday, calendar, { validFrom: '2020-01-01' })
    const people = []
    for (const name of ['A', 'B', 'C', 'D', 'E']) {
      people.push(
        await fx.employee(co, { fullName: name, versions: [{ validFrom: '2024-01-01' }] }),
      )
    }
    // Someone who left before `from` is not in the batch.
    const leaver = await fx.employee(co, {
      fullName: 'Leaver',
      versions: [{ validFrom: '2020-01-01', validTo: '2023-01-01' }],
    })
    const recompute = createTestRecompute(handle.db, createTestClock(), { batchSize: 2 })
    const job = await fx.job(co, { type: 'cat', categoryId: holiday.id, from: '2024-01-01' })

    await recompute.runOne('test-worker')

    const batches = await listBatchesOfJob(handle.db, co.companyId, job.id)
    const idLists = batches.map((batch) => (batch.scope as { ids: string[] }).ids)
    expect(idLists.map((ids) => ids.length).toSorted()).toEqual([1, 2, 2])
    expect(idLists.flat().toSorted()).toEqual(sortedIds(...people.map((person) => person.id)))
    expect(idLists.flat()).not.toContain(leaver.id)
    expect(batches.every((batch) => batch.batchOf === job.id && batch.status === 'queued')).toBe(
      true,
    )

    expect(await recompute.drain()).toBe(3)
    const { rows } = await snapshot(handle.db, co.companyId)
    expect(new Set(rows.map((row) => row.employeeId))).toEqual(new Set(people.map((p) => p.id)))
  })

  it('rule job: recomputes who newly matches and who held the policy, not unrelated people', async () => {
    const co = await fx.company()
    const design = await fx.department(co, 'Design')
    const marketing = await fx.department(co, 'Marketing')
    const sales = await fx.department(co, 'Sales')
    const apps = await fx.category(co, { key: 'app_access', cardinality: 'many' })
    const figma = await fx.policy(co, apps, 'Figma')
    const slack = await fx.policy(co, apps, 'Slack')
    await fx.rule(co, {
      name: 'Everyone Slack',
      validFrom: '2020-01-01',
      priority: null,
      policies: [slack],
      include: [[]],
    })
    const { ruleId, versionId } = await fx.rule(co, {
      name: 'Figma for design',
      validFrom: '2020-01-01',
      priority: null,
      policies: [figma],
      include: [[['department_id', 'is', design]]],
    })
    const designer = await fx.employee(co, {
      fullName: 'Designer',
      versions: [{ validFrom: '2024-01-01', departmentId: design }],
    })
    const marketer = await fx.employee(co, {
      fullName: 'Marketer',
      versions: [{ validFrom: '2024-01-01', departmentId: marketing }],
    })
    const seller = await fx.employee(co, {
      fullName: 'Seller',
      versions: [{ validFrom: '2024-01-01', departmentId: sales }],
    })
    const recompute = createTestRecompute(handle.db, createTestClock(), { batchSize: 1 })
    await fx.job(co, {
      type: 'employees',
      ids: [designer.id, marketer.id, seller.id],
      from: '2024-01-01',
    })
    await recompute.drain()
    const before = await snapshot(handle.db, co.companyId)

    // From 1 Jun the rule gives Figma to marketing instead of design.
    await supersedeRuleVersions(handle.db, co.companyId, [versionId], clockInstant())
    await fx.ruleVersion(co, ruleId, {
      version: 2,
      validFrom: '2020-01-01',
      validTo: '2026-06-01',
      priority: null,
      policies: [figma],
      include: [[['department_id', 'is', design]]],
    })
    await fx.ruleVersion(co, ruleId, {
      version: 3,
      validFrom: '2026-06-01',
      priority: null,
      policies: [figma],
      include: [[['department_id', 'is', marketing]]],
    })
    const scope = { type: 'rule', ruleId, from: '2026-06-01' } as const
    const job = await fx.job(co, scope)

    await recompute.runOne('test-worker')
    const batches = await listBatchesOfJob(handle.db, co.companyId, job.id)
    const batchIds = batches.flatMap((batch) => (batch.scope as { ids: string[] }).ids)
    expect(batchIds).toContain(designer.id) // held Figma, no longer matches (B)
    expect(batchIds).toContain(marketer.id) // newly matches (A)
    expect(batchIds).not.toContain(seller.id) // unrelated
    expect(batches).toHaveLength(batchIds.length) // batch size 1
    expect(batches.every((batch) => (batch.scope as { from: string }).from === '2026-06-01')).toBe(
      true,
    )

    await recompute.drain()
    const after = await snapshot(handle.db, co.companyId)
    const figmaRows = (id: string) =>
      rowsOf(after.rows, id)
        .filter((row) => row.policyId === figma.id)
        .map((row) => [row.validFrom, row.validTo])
    expect(figmaRows(designer.id)).toEqual([['2024-01-01', '2026-06-01']])
    expect(figmaRows(marketer.id)).toEqual([['2026-06-01', null]])
    expect(figmaRows(seller.id)).toEqual([])
    // Slack rows keep their ids and ranges (their reason, the category decision, may be refreshed).
    const slackRows = (rows: typeof after.rows) =>
      rows
        .filter((row) => row.policyId === slack.id)
        .map((row) => ({ id: row.id, validFrom: row.validFrom, validTo: row.validTo }))
    expect(slackRows(after.rows)).toEqual(slackRows(before.rows))
    expect(changeOutline(after.changes.slice(before.changes.length))).toEqual(
      expect.arrayContaining([
        {
          employeeId: designer.id,
          categoryId: apps.id,
          effectiveDate: '2026-06-01',
          before: sortedIds(figma.id, slack.id),
          after: [slack.id],
        },
        {
          employeeId: marketer.id,
          categoryId: apps.id,
          effectiveDate: '2026-06-01',
          before: [slack.id],
          after: sortedIds(figma.id, slack.id),
        },
      ]),
    )
    expect(after.changes.length - before.changes.length).toBe(2)

    await expectRepeatWritesNothing(handle.db, fx, co, scope, recompute)
  })

  it('rule job prefilter keeps people a derived-field condition might match and drops the rest', async () => {
    const co = await fx.company()
    const vacation = await fx.category(co, { key: 'vacation', cardinality: 'one' })
    const twenty = await fx.policy(co, vacation, '20 days')
    const { ruleId } = await fx.rule(co, {
      name: 'Two-year US vacation',
      validFrom: '2020-01-01',
      priority: null,
      policies: [twenty],
      include: [
        [
          ['tenure_months', 'gte', 24],
          ['country', 'is', 'US'],
        ],
      ],
    })
    const veteran = await fx.employee(co, {
      fullName: 'Veteran',
      versions: [{ validFrom: '2020-01-01', country: 'US' }],
    })
    const newcomer = await fx.employee(co, {
      fullName: 'Newcomer',
      versions: [{ validFrom: '2026-01-01', country: 'US' }],
    })
    const german = await fx.employee(co, {
      fullName: 'German',
      versions: [{ validFrom: '2020-01-01', country: 'DE', state: null }],
    })
    const recompute = createTestRecompute(handle.db, createTestClock())
    const job = await fx.job(co, { type: 'rule', ruleId, from: '2026-01-01' })

    await recompute.runOne('test-worker')

    const batches = await listBatchesOfJob(handle.db, co.companyId, job.id)
    const ids = batches.flatMap((batch) => (batch.scope as { ids: string[] }).ids)
    expect(ids.toSorted()).toEqual(sortedIds(veteran.id, newcomer.id))
    expect(ids).not.toContain(german.id)
  })
})

/** Supersede timestamps in these tests: the fixtures' recorded_at. */
const clockInstant = (): Date => new Date('2026-12-06T12:00:00Z')
