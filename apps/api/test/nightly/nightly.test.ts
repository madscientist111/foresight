import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/db/client.js'
import { listNightlyRunsForCompany } from '../../src/db/queries/nightly_runs.queries.js'
import { getRecomputeJobById } from '../../src/db/queries/recompute_jobs.queries.js'
import { createSystemClock } from '../../src/lib/clock.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { createNightly } from '../../src/nightly/index.js'
import { createFixtures, type Fixtures } from '../fixtures/index.js'
import { createTestDb } from '../helpers/db.js'
import { changeOutline, createTestClock, rowsOf, snapshot } from '../recompute/helpers.js'
import {
  catchAppError,
  createNightlyKit,
  drainInitial,
  employeeIdsOfJobs,
  insertDoneNightlyRun,
  rowsOfCategory,
  scopeKeysOfJobs,
} from './helpers.js'

describe('nightly run', () => {
  let handle: DbHandle
  let fx: Fixtures

  beforeAll(async () => {
    handle = await createTestDb()
    fx = createFixtures(handle.db)
  })

  afterAll(async () => {
    await handle.close()
  })

  it('C1: Sam reaches 24 months on 2026-12-07, so the nightly run moves him to 20 days', async () => {
    const co = await fx.company()
    const vacation = await fx.category(co, { key: 'vacation', cardinality: 'one' })
    const fifteen = await fx.policy(co, vacation, '15 days')
    const twenty = await fx.policy(co, vacation, '20 days')
    await fx.categoryDefault(co, vacation, fifteen, { validFrom: '2020-01-01' })
    await fx.rule(co, {
      name: 'Two-year vacation',
      validFrom: '2020-01-01',
      priority: null,
      policies: [twenty],
      include: [[['tenure_months', 'gte', 24]]],
    })
    const sam = await fx.employee(co, {
      fullName: 'Sam',
      versions: [{ validFrom: '2024-12-07' }],
    })
    const lee = await fx.employee(co, {
      fullName: 'Lee',
      versions: [{ validFrom: '2025-03-01' }],
    })
    const clock = createTestClock()
    const kit = createNightlyKit(handle.db, clock)
    await drainInitial(kit, fx, co, [sam.id, lee.id], '2024-12-07')

    const before = await snapshot(handle.db, co.companyId)
    expect(rowsOf(before.rows, sam.id)).toEqual([
      {
        employeeId: sam.id,
        categoryId: vacation.id,
        policyId: fifteen.id,
        source: 'default',
        validFrom: '2024-12-07',
        validTo: null,
      },
    ])
    expect(rowsOf(before.rows, lee.id)).toEqual([
      {
        employeeId: lee.id,
        categoryId: vacation.id,
        policyId: fifteen.id,
        source: 'default',
        validFrom: '2025-03-01',
        validTo: null,
      },
    ])

    const result = await kit.nightly.runNightly(co.companyId, '2026-12-07')
    expect(result.runDates).toEqual(['2026-12-07'])
    expect(result.today).toBe('2026-12-07')
    expect(clock.today()).toBe('2026-12-07')
    expect(result.jobIds.length).toBeGreaterThan(0)
    await kit.recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    expect(rowsOf(after.rows, sam.id)).toEqual([
      {
        employeeId: sam.id,
        categoryId: vacation.id,
        policyId: fifteen.id,
        source: 'default',
        validFrom: '2024-12-07',
        validTo: '2026-12-07',
      },
      {
        employeeId: sam.id,
        categoryId: vacation.id,
        policyId: twenty.id,
        source: 'rule',
        validFrom: '2026-12-07',
        validTo: null,
      },
    ])
    const newChanges = after.changes.filter((change) => change.effectiveDate === '2026-12-07')
    expect(changeOutline(newChanges)).toEqual([
      {
        employeeId: sam.id,
        categoryId: vacation.id,
        effectiveDate: '2026-12-07',
        before: [fifteen.id],
        after: [twenty.id],
      },
    ])

    // Lee is a year from the threshold: same rows, no notice for the day.
    expect(rowsOf(after.rows, lee.id)).toEqual(rowsOf(before.rows, lee.id))
    expect(changeOutline(after.changes, lee.id)).toEqual(changeOutline(before.changes, lee.id))

    const runs = await listNightlyRunsForCompany(handle.db, co.companyId)
    expect(runs.map((run) => [run.runDate, run.status])).toEqual([['2026-12-07', 'done']])

    // The repeat of a run that already happened writes nothing and records nothing.
    const repeat = await kit.nightly.runNightly(co.companyId, '2026-12-07')
    expect(repeat).toEqual({ runDates: [], jobIds: [], today: '2026-12-07' })
    expect(await kit.recompute.drain()).toBe(0)
    expect(await snapshot(handle.db, co.companyId)).toEqual(after)
    expect(await listNightlyRunsForCompany(handle.db, co.companyId)).toHaveLength(1)
  })

  it('C4: a rule version starting 2027-01-01 is applied by the nightly run of that day', async () => {
    const co = await fx.company()
    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const monthly = await fx.policy(co, pay, 'Monthly')
    const semi = await fx.policy(co, pay, 'Semi-monthly')
    await fx.categoryDefault(co, pay, monthly, { validFrom: '2020-01-01' })
    const rule = await fx.rule(co, {
      name: 'Semi-monthly from 2027',
      validFrom: '2027-01-01',
      priority: null,
      policies: [semi],
      include: [[]],
    })
    const employee = await fx.employee(co, {
      fullName: 'Robin',
      versions: [{ validFrom: '2024-01-01' }],
    })
    const clock = createTestClock()
    const kit = createNightlyKit(handle.db, clock)
    await drainInitial(kit, fx, co, [employee.id], '2024-01-01')
    await insertDoneNightlyRun(handle.db, co.companyId, '2026-12-30', clock)

    const before = await snapshot(handle.db, co.companyId)
    expect(rowsOfCategory(before, employee.id, pay.id)).toEqual([
      [monthly.id, 'default', '2024-01-01', null],
    ])

    // The save happened in December; the last day of 2026 has no boundary in it at all.
    const december = await kit.nightly.runNightly(co.companyId, '2026-12-31')
    expect(december.runDates).toEqual(['2026-12-31'])
    expect(december.jobIds).toEqual([])
    expect(await kit.recompute.drain()).toBe(0)
    expect(await snapshot(handle.db, co.companyId)).toEqual(before)

    const january = await kit.nightly.runNightly(co.companyId, '2027-01-01')
    expect(january.runDates).toEqual(['2027-01-01'])
    expect(january.jobIds).toHaveLength(1)
    const [ruleJobId] = january.jobIds
    if (ruleJobId === undefined) throw new Error('nightly test: no rule job queued')
    expect((await getRecomputeJobById(handle.db, co.companyId, ruleJobId))?.scopeKey).toBe(
      `rule:${rule.ruleId}`,
    )
    // The rule job splits into the batch of people it names, so the drain settles both.
    expect(await kit.recompute.drain()).toBe(2)

    const after = await snapshot(handle.db, co.companyId)
    expect(rowsOfCategory(after, employee.id, pay.id)).toEqual([
      [monthly.id, 'default', '2024-01-01', '2027-01-01'],
      [semi.id, 'rule', '2027-01-01', null],
    ])
    expect(
      changeOutline(after.changes.filter((change) => change.effectiveDate === '2027-01-01')),
    ).toEqual([
      {
        employeeId: employee.id,
        categoryId: pay.id,
        effectiveDate: '2027-01-01',
        before: [monthly.id],
        after: [semi.id],
      },
    ])
  })

  it('catch-up: one run covers every missed boundary between the last run and the target', async () => {
    const co = await fx.company()
    const plan = await fx.category(co, { key: 'plan', cardinality: 'one' })
    const planA = await fx.policy(co, plan, 'Plan A')
    const planB = await fx.policy(co, plan, 'Plan B')
    const rule = await fx.rule(co, {
      name: 'Plan change',
      validFrom: '2020-01-01',
      validTo: '2026-12-08',
      priority: null,
      policies: [planA],
      include: [[]],
    })
    await fx.ruleVersion(co, rule.ruleId, {
      version: 2,
      validFrom: '2026-12-08',
      validTo: null,
      priority: null,
      policies: [planB],
      include: [[]],
    })

    const perks = await fx.category(co, { key: 'perks', cardinality: 'one' })
    const standard = await fx.policy(co, perks, 'Standard perks')
    const premium = await fx.policy(co, perks, 'Premium perks')
    await fx.categoryDefault(co, perks, standard, { validFrom: '2020-01-01' })
    const employee = await fx.employee(co, {
      fullName: 'Casey',
      versions: [{ validFrom: '2024-01-01' }],
    })
    await fx.override(co, {
      employeeId: employee.id,
      policyId: premium.id,
      kind: 'pin',
      validFrom: '2024-01-01',
      validTo: '2026-12-09',
      reason: 'signed offer',
    })

    const clock = createTestClock()
    const kit = createNightlyKit(handle.db, clock)
    await drainInitial(kit, fx, co, [employee.id], '2024-01-01')
    await insertDoneNightlyRun(handle.db, co.companyId, '2026-12-06', clock)

    const result = await kit.nightly.runNightly(co.companyId, '2026-12-10')
    expect(result.runDates).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'])
    await kit.recompute.drain()

    const runs = await listNightlyRunsForCompany(handle.db, co.companyId)
    expect(runs.map((run) => run.runDate)).toEqual([
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
    ])

    const after = await snapshot(handle.db, co.companyId)
    expect(rowsOfCategory(after, employee.id, plan.id)).toEqual([
      [planA.id, 'rule', '2024-01-01', '2026-12-08'],
      [planB.id, 'rule', '2026-12-08', null],
    ])
    expect(rowsOfCategory(after, employee.id, perks.id)).toEqual([
      [premium.id, 'override', '2024-01-01', '2026-12-09'],
      [standard.id, 'default', '2026-12-09', null],
    ])
    expect(
      changeOutline(after.changes.filter((change) => change.effectiveDate === '2026-12-08')),
    ).toEqual([
      {
        employeeId: employee.id,
        categoryId: plan.id,
        effectiveDate: '2026-12-08',
        before: [planA.id],
        after: [planB.id],
      },
    ])
    expect(
      changeOutline(after.changes.filter((change) => change.effectiveDate === '2026-12-09')),
    ).toEqual([
      {
        employeeId: employee.id,
        categoryId: perks.id,
        effectiveDate: '2026-12-09',
        before: [premium.id],
        after: [standard.id],
      },
    ])
    expect(after.rows.filter((row) => row.validFrom > '2026-12-10')).toEqual([])
  })

  it('clamps a hire on the 31st: the 1-month boundary is 29 Feb in a leap year', async () => {
    const co = await fx.company()
    const leave = await fx.category(co, { key: 'leave', cardinality: 'one' })
    const zero = await fx.policy(co, leave, '0 months')
    const one = await fx.policy(co, leave, '1 month')
    await fx.categoryDefault(co, leave, zero, { validFrom: '2020-01-01' })
    await fx.rule(co, {
      name: 'One month of leave',
      validFrom: '2020-01-01',
      priority: null,
      policies: [one],
      include: [[['tenure_months', 'gte', 1]]],
    })
    const employee = await fx.employee(co, {
      fullName: 'Jan',
      versions: [{ validFrom: '2024-01-31' }],
    })
    const clock = createTestClock('2024-02-28')
    const kit = createNightlyKit(handle.db, clock)
    await drainInitial(kit, fx, co, [employee.id], '2024-01-31')
    expect(rowsOfCategory(await snapshot(handle.db, co.companyId), employee.id, leave.id)).toEqual([
      [zero.id, 'default', '2024-01-31', null],
    ])

    const result = await kit.nightly.runNightly(co.companyId, '2024-02-29')
    expect(result.runDates).toEqual(['2024-02-29'])
    expect(await employeeIdsOfJobs(handle.db, co.companyId, result.jobIds)).toContain(employee.id)
    await kit.recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    expect(rowsOfCategory(after, employee.id, leave.id)).toEqual([
      [zero.id, 'default', '2024-01-31', '2024-02-29'],
      [one.id, 'rule', '2024-02-29', null],
    ])
  })

  it('a manager flip gives the new manager their training on the flip date, not before', async () => {
    const co = await fx.company()
    const trainings = await fx.category(co, { key: 'trainings', cardinality: 'many' })
    const managerTraining = await fx.policy(co, trainings, 'Manager training')
    await fx.rule(co, {
      name: 'Managers',
      validFrom: '2020-01-01',
      priority: null,
      policies: [managerTraining],
      include: [[['manages_anyone', 'is', true]]],
    })
    const ana = await fx.employee(co, {
      fullName: 'Ana',
      versions: [{ validFrom: '2024-01-01' }],
    })
    const dana = await fx.employee(co, {
      fullName: 'Dana',
      versions: [{ validFrom: '2024-01-01' }, { validFrom: '2026-12-08', managerId: ana.id }],
    })
    const clock = createTestClock()
    const kit = createNightlyKit(handle.db, clock)
    await drainInitial(kit, fx, co, [ana.id, dana.id], '2024-01-01')
    expect(rowsOf((await snapshot(handle.db, co.companyId)).rows, ana.id)).toEqual([])
    await insertDoneNightlyRun(handle.db, co.companyId, '2026-12-06', clock)

    const result = await kit.nightly.runNightly(co.companyId, '2026-12-08')
    expect(result.runDates).toEqual(['2026-12-07', '2026-12-08'])
    await kit.recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    expect(rowsOf(after.rows, ana.id)).toEqual([
      {
        employeeId: ana.id,
        categoryId: trainings.id,
        policyId: managerTraining.id,
        source: 'rule',
        validFrom: '2026-12-08',
        validTo: null,
      },
    ])
    expect(
      after.rows.filter((row) => row.employeeId === ana.id && row.validFrom < '2026-12-08'),
    ).toEqual([])
  })

  it('a hire whose first version starts in the future gets her rows on that day', async () => {
    const co = await fx.company()
    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const monthly = await fx.policy(co, pay, 'Monthly')
    await fx.categoryDefault(co, pay, monthly, { validFrom: '2020-01-01' })
    const nina = await fx.employee(co, {
      fullName: 'Nina',
      versions: [{ validFrom: '2027-01-05' }],
    })
    const clock = createTestClock()
    const kit = createNightlyKit(handle.db, clock)
    await drainInitial(kit, fx, co, [nina.id], '2026-12-06')
    expect(rowsOf((await snapshot(handle.db, co.companyId)).rows, nina.id)).toEqual([])
    await insertDoneNightlyRun(handle.db, co.companyId, '2027-01-04', clock)

    const result = await kit.nightly.runNightly(co.companyId, '2027-01-05')
    expect(result.runDates).toEqual(['2027-01-05'])
    await kit.recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    expect(rowsOfCategory(after, nina.id, pay.id)).toEqual([
      [monthly.id, 'default', '2027-01-05', null],
    ])
    expect(changeOutline(after.changes, nina.id)).toEqual([
      {
        employeeId: nina.id,
        categoryId: pay.id,
        effectiveDate: '2027-01-05',
        before: [],
        after: [monthly.id],
      },
    ])
  })

  it('closes a group rule and opens a new category default on their own boundary days', async () => {
    const co = await fx.company()
    const beta = await fx.group(co, 'Beta')
    const tools = await fx.category(co, { key: 'tools', cardinality: 'many' })
    const betaTools = await fx.policy(co, tools, 'Beta tools')
    await fx.rule(co, {
      name: 'Beta tools',
      validFrom: '2020-01-01',
      priority: null,
      policies: [betaTools],
      include: [[['group', 'is', beta]]],
    })
    const parking = await fx.category(co, { key: 'parking', cardinality: 'one' })
    const basic = await fx.policy(co, parking, 'Basic')
    await fx.categoryDefault(co, parking, basic, { validFrom: '2026-12-09' })
    const employee = await fx.employee(co, {
      fullName: 'Eve',
      versions: [{ validFrom: '2024-01-01' }],
    })
    await fx.membership(co, {
      groupId: beta,
      employeeId: employee.id,
      validFrom: '2024-01-01',
      validTo: '2026-12-08',
    })
    const clock = createTestClock()
    const kit = createNightlyKit(handle.db, clock)
    await drainInitial(kit, fx, co, [employee.id], '2024-01-01')

    const before = await snapshot(handle.db, co.companyId)
    expect(rowsOfCategory(before, employee.id, tools.id)).toEqual([
      [betaTools.id, 'rule', '2024-01-01', null],
    ])
    expect(rowsOfCategory(before, employee.id, parking.id)).toEqual([])
    await insertDoneNightlyRun(handle.db, co.companyId, '2026-12-06', clock)

    const result = await kit.nightly.runNightly(co.companyId, '2026-12-09')
    expect(result.runDates).toEqual(['2026-12-07', '2026-12-08', '2026-12-09'])
    expect(await scopeKeysOfJobs(handle.db, co.companyId, result.jobIds)).toContain(
      `cat:${parking.id}`,
    )
    await kit.recompute.drain()

    const after = await snapshot(handle.db, co.companyId)
    expect(rowsOfCategory(after, employee.id, tools.id)).toEqual([
      [betaTools.id, 'rule', '2024-01-01', '2026-12-08'],
    ])
    expect(rowsOfCategory(after, employee.id, parking.id)).toEqual([
      [basic.id, 'default', '2026-12-09', null],
    ])
  })

  it('a real clock refuses a date after the company local today and never moves', async () => {
    const co = await fx.company()
    // 09:00Z is 01:00 in Los Angeles, so the company's today is 2026-12-07.
    const clock = createSystemClock('America/Los_Angeles', {
      now: () => new Date('2026-12-07T09:00:00Z'),
    })
    const nightly = createNightly({ db: handle.db, clock, logger: createSilentLogger() })
    expect(clock.today()).toBe('2026-12-07')

    const refusal = await catchAppError(nightly.runNightly(co.companyId, '2026-12-08'))
    expect(refusal.status).toBe(422)
    expect(refusal.code).toBe('date_in_future')
    expect(clock.today()).toBe('2026-12-07')

    const result = await nightly.runNightly(co.companyId, '2026-12-07')
    expect(result).toEqual({ runDates: ['2026-12-07'], jobIds: [], today: '2026-12-07' })
    expect(clock.today()).toBe('2026-12-07')
  })
})
