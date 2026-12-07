// Timing spike for one company-wide rule job, LLD "Throughput": per-employee cost under about 20 ms.
//
//   pnpm --filter @foresight/api build && node apps/api/scripts/spike-recompute.ts [employees]
//
// The employees default to 2,000. The spike measures the built API (`../dist`), not a second
// transpile of the sources, and it seeds in memory, so nothing it does touches a real database.

import { performance } from 'node:perf_hooks'
import {
  createBuilders,
  type CategoryRef,
  type CompanyRef,
  type ConditionSpec,
  type EmployeeVersionSpec,
  type PolicyRef,
} from '../dist/db/builders.js'
import { createDb, type Db } from '../dist/db/client.js'
import { runMigrations } from '../dist/db/migrate.js'
import { insertRecomputeJob, listBatchesOfJob } from '../dist/db/queries/recompute_jobs.queries.js'
import { listAssignmentsForCompany } from '../dist/db/queries/policy_assignments.queries.js'
import { createPinnedClock } from '../dist/lib/clock.js'
import { addDays, addMonths, minDate } from '../dist/lib/dates.js'
import { createSilentLogger } from '../dist/lib/logger.js'
import { uuidv7 } from '../dist/lib/uuid.js'
import { createRecompute } from '../dist/recompute/index.js'

/** The pinned demo date and its instant, so every row and job in the spike is reproducible. */
const TODAY = '2026-12-06'
const NOW = new Date('2026-12-06T12:00:00Z')

const DEFAULT_EMPLOYEES = 2_000
/** Everyone is hired inside this window, so even the newest hire has a version live this year. */
const FIRST_HIRE_DATE = '2018-01-01'
const LAST_HIRE_DATE = '2026-06-30'
/** The date the measured rule job starts from. */
const RULE_JOB_FROM = '2026-01-01'

const DEPARTMENT_NAMES = ['Engineering', 'Sales', 'People', 'Finance']

/** Country and state mix of the demo company, weighted towards the US. */
const PLACES: [country: string, state: string | null][] = [
  ['US', 'CA'],
  ['US', 'CA'],
  ['US', 'TX'],
  ['US', 'NY'],
  ['US', 'WA'],
  ['US', null],
  ['GB', null],
  ['DE', null],
]

type EmploymentType = NonNullable<EmployeeVersionSpec['employmentType']>
type WorkMode = NonNullable<EmployeeVersionSpec['workMode']>

const EMPLOYMENT_TYPES: EmploymentType[] = [
  'full_time',
  'full_time',
  'full_time',
  'full_time',
  'part_time',
  'contractor',
]

const WORK_MODES: WorkMode[] = ['office', 'hybrid', 'remote']

type CategorySpec = {
  key: string
  cardinality: 'one' | 'many'
  policies: string[]
  defaultPolicy: string | null
}

/** The demo company's five categories; defaults only where the demo has one. */
const CATEGORIES: CategorySpec[] = [
  {
    key: 'pay_schedule',
    cardinality: 'one',
    policies: ['Weekly', 'Bi-weekly', 'Semi-monthly', 'Monthly'],
    defaultPolicy: 'Monthly',
  },
  {
    key: 'vacation',
    cardinality: 'one',
    policies: ['15 days', '20 days', 'Executive flexible'],
    defaultPolicy: null,
  },
  {
    key: 'holiday_calendar',
    cardinality: 'one',
    policies: ['US holidays', 'UK holidays'],
    defaultPolicy: 'US holidays',
  },
  {
    key: 'app_access',
    cardinality: 'many',
    policies: ['Slack', 'GitHub', 'Figma', 'Salesforce'],
    defaultPolicy: null,
  },
  {
    key: 'trainings',
    cardinality: 'many',
    policies: ['Security basics', 'CA meal break', 'Manager training'],
    defaultPolicy: null,
  },
]

type RuleSpec = {
  name: string
  priority: number | null
  policies: string[]
  include: ConditionSpec[][]
  exclude?: ConditionSpec[][]
}

/** The demo company's rules, including the `everyone` rule the measured job runs for. */
const EVERYONE_RULE = 'Everyone basics'

const departmentOf = (departments: Map<string, string>, name: string): string => {
  const id = departments.get(name)
  if (id === undefined) throw new Error(`spike: no department "${name}"`)
  return id
}

const ruleSpecs = (departments: Map<string, string>): RuleSpec[] => [
  {
    name: 'California semi-monthly',
    priority: null,
    policies: ['pay_schedule/Semi-monthly'],
    include: [
      [
        ['country', 'is', 'US'],
        ['state', 'is', 'CA'],
        ['pay_type', 'is', 'salaried'],
      ],
    ],
  },
  {
    name: 'US bi-weekly',
    priority: 10,
    policies: ['pay_schedule/Bi-weekly'],
    include: [[['country', 'is', 'US']]],
  },
  {
    name: 'US hourly weekly',
    priority: null,
    policies: ['pay_schedule/Weekly'],
    include: [
      [
        ['country', 'is', 'US'],
        ['pay_type', 'is', 'hourly'],
      ],
    ],
  },
  {
    name: 'Contractor monthly',
    priority: null,
    policies: ['pay_schedule/Monthly'],
    include: [[['employment_type', 'is', 'contractor']]],
  },
  {
    name: 'Two-year vacation',
    priority: 5,
    policies: ['vacation/20 days'],
    include: [[['tenure_months', 'gte', 24]]],
  },
  {
    name: 'Executive vacation',
    priority: 1,
    policies: ['vacation/Executive flexible'],
    include: [[['position_level', 'gte', 80]]],
  },
  {
    name: 'US holidays',
    priority: null,
    policies: ['holiday_calendar/US holidays'],
    include: [[['country', 'is', 'US']]],
  },
  {
    name: 'UK holidays',
    priority: null,
    policies: ['holiday_calendar/UK holidays'],
    include: [[['country', 'is', 'GB']]],
  },
  {
    name: EVERYONE_RULE,
    priority: null,
    policies: ['app_access/Slack', 'trainings/Security basics'],
    include: [[]],
  },
  {
    name: 'Engineering tools',
    priority: null,
    policies: ['app_access/GitHub'],
    include: [
      [
        ['department_id', 'is', departmentOf(departments, 'Engineering')],
        ['position_level', 'gte', 60],
      ],
    ],
    exclude: [[['employment_type', 'is', 'contractor']]],
  },
  {
    name: 'Sales tools',
    priority: null,
    policies: ['app_access/Salesforce'],
    include: [[['department_id', 'is', departmentOf(departments, 'Sales')]]],
  },
  {
    name: 'CA meal break',
    priority: null,
    policies: ['trainings/CA meal break'],
    include: [
      [
        ['state', 'is', 'CA'],
        ['pay_type', 'is', 'hourly'],
      ],
    ],
  },
  {
    name: 'Manager training',
    priority: null,
    policies: ['trainings/Manager training'],
    include: [[['manages_anyone', 'is', true]]],
  },
]

/** A deterministic stream (an LCG), so the same employee count always builds the same company. */
const createRandom = (seed: number) => {
  let state = seed >>> 0
  return (bound: number): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state % bound
  }
}

const pick = <T>(values: readonly T[], random: (bound: number) => number): T => {
  const value = values[random(values.length)]
  if (value === undefined) throw new Error('spike: empty value list')
  return value
}

const policyOf = (policies: Map<string, PolicyRef>, ref: string): PolicyRef => {
  const policy = policies.get(ref)
  if (policy === undefined) throw new Error(`spike: no policy "${ref}"`)
  return policy
}

const daysBetween = (from: string, to: string): number => {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  return Math.round((end - start) / 86_400_000)
}

type Seeded = {
  companyId: string
  everyoneRuleId: string
  earliestHireDate: string
  employeeIds: string[]
}

/** The demo company: categories, policies, rule versions, departments and `employeeCount` people. */
const seedCompany = async (db: Db, employeeCount: number): Promise<Seeded> =>
  db.transaction(async (tx) => {
    const builders = createBuilders(tx, { now: NOW })
    const co: CompanyRef = await builders.company({ name: 'Spike Co', slug: 'spike-co' })

    const departments = new Map<string, string>()
    for (const name of DEPARTMENT_NAMES) {
      departments.set(name, await builders.department(co, name))
    }

    const policies = new Map<string, PolicyRef>()
    for (const spec of CATEGORIES) {
      const category: CategoryRef = await builders.category(co, {
        key: spec.key,
        cardinality: spec.cardinality,
      })
      for (const name of spec.policies) {
        policies.set(`${spec.key}/${name}`, await builders.policy(co, category, name))
      }
      if (spec.defaultPolicy !== null) {
        await builders.categoryDefault(
          co,
          category,
          policyOf(policies, `${spec.key}/${spec.defaultPolicy}`),
          { validFrom: '2020-01-01' },
        )
      }
    }

    const ruleIds = new Map<string, string>()
    for (const spec of ruleSpecs(departments)) {
      const { ruleId } = await builders.rule(co, {
        name: spec.name,
        validFrom: '2020-01-01',
        validTo: null,
        priority: spec.priority,
        policies: spec.policies.map((ref) => policyOf(policies, ref)),
        include: spec.include,
        exclude: spec.exclude ?? [],
      })
      ruleIds.set(spec.name, ruleId)
    }

    const everyoneRuleId = ruleIds.get(EVERYONE_RULE)
    if (everyoneRuleId === undefined) throw new Error(`spike: no "${EVERYONE_RULE}" rule`)

    const random = createRandom(0x5ee6)
    const hireWindow = daysBetween(FIRST_HIRE_DATE, LAST_HIRE_DATE)
    const employeeIds: string[] = []
    let earliestHireDate = TODAY

    for (let index = 0; index < employeeCount; index += 1) {
      const hireDate = addDays(FIRST_HIRE_DATE, random(hireWindow))
      earliestHireDate = minDate(earliestHireDate, hireDate)

      // One in eight people manages the seven who follow, so `manages_anyone` has real answers.
      const managesOthers = index % 8 === 0
      const managerIndex = index % 8 === 0 ? undefined : index - (index % 8)
      const [country, state] = pick(PLACES, random)
      const departmentName = pick(DEPARTMENT_NAMES, random)
      const employmentType = pick(EMPLOYMENT_TYPES, random)
      const positionLevel = managesOthers ? 60 + random(30) : 20 + random(45)

      const hireVersion: EmployeeVersionSpec = {
        validFrom: hireDate,
        country,
        state,
        departmentId: departmentOf(departments, departmentName),
        employmentType,
        payType: random(4) === 0 ? 'hourly' : 'salaried',
        positionType: managesOthers ? 'manager' : 'ic',
        positionLevel,
        workMode: pick(WORK_MODES, random),
        managerId: managerIndex === undefined ? null : (employeeIds[managerIndex] ?? null),
      }

      // One to three versions: a hire row, then a raise, a move or a new work mode a year apart.
      const versions: EmployeeVersionSpec[] = [hireVersion]
      const versionCount = 1 + random(3)
      for (let version = 1; version < versionCount; version += 1) {
        const validFrom = addMonths(hireDate, 12 * version)
        if (validFrom >= TODAY) break
        const change = random(3)
        versions.push({
          validFrom,
          departmentId:
            change === 0 ? departmentOf(departments, pick(DEPARTMENT_NAMES, random)) : undefined,
          positionLevel: change === 1 ? positionLevel + 5 + random(10) : undefined,
          workMode: change === 2 ? pick(WORK_MODES, random) : undefined,
        })
      }

      const employee = await builders.employee(co, {
        fullName: `Employee ${index}`,
        versions,
      })
      employeeIds.push(employee.id)
    }

    return { companyId: co.companyId, everyoneRuleId, earliestHireDate, employeeIds }
  })

/** One line per measured pass: employees, milliseconds, rate and per-person cost. */
const report = (label: string, employees: number, ms: number, detail = ''): string => {
  const rate = employees === 0 ? 0 : employees / (ms / 1_000)
  const perEmployee = employees === 0 ? 0 : ms / employees
  return `${label}: ${employees} employees in ${ms.toFixed(0)} ms -> ${rate.toFixed(1)} employees/s, ${perEmployee.toFixed(1)} ms/employee${detail}`
}

const idsOf = (scope: unknown): string[] => {
  if (typeof scope !== 'object' || scope === null) return []
  const ids: unknown = (scope as { ids?: unknown }).ids
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
}

const batchLabel = (count: number): string => `${count} batch${count === 1 ? '' : 'es'} of 500`

const assignmentRowCount = async (db: Db, companyId: string): Promise<number> =>
  (await listAssignmentsForCompany(db, companyId)).length

const readEmployeeCount = (): number => {
  const [argument] = process.argv.slice(2)
  if (argument === undefined) return DEFAULT_EMPLOYEES
  const count = Number(argument)
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`employees must be a positive integer, got "${argument}"`)
  }
  return count
}

const main = async (): Promise<void> => {
  const employeeCount = readEmployeeCount()
  const handle = await createDb({})

  try {
    await runMigrations(handle)
    const { db } = handle

    const seedStarted = performance.now()
    const seeded = await seedCompany(db, employeeCount)
    const seedMs = performance.now() - seedStarted
    console.log(
      `seed: ${employeeCount} employees in ${seedMs.toFixed(0)} ms (earliest hire ${seeded.earliestHireDate})`,
    )

    const clock = createPinnedClock(TODAY, { now: () => NOW })
    const recompute = createRecompute({ db, clock, logger: createSilentLogger() })

    const enqueue = async (
      scope: Record<string, unknown>,
      scopeKey: string | null,
    ): Promise<string> => {
      const job = await insertRecomputeJob(db, seeded.companyId, {
        id: uuidv7(),
        scope,
        scopeKey,
        batchOf: null,
        causeEventId: null,
        status: 'queued',
        attempts: 0,
        runAfter: NOW,
      })
      return job.id
    }

    // The first pass over a fresh database: everyone from their first version, so every row is new.
    await enqueue(
      { type: 'employees', ids: seeded.employeeIds, from: seeded.earliestHireDate },
      null,
    )
    const warmupStarted = performance.now()
    await recompute.drain()
    const warmupMs = performance.now() - warmupStarted
    const rowsWritten = await assignmentRowCount(db, seeded.companyId)
    console.log(
      report('initial employees job', employeeCount, warmupMs, `, ${rowsWritten} rows written`),
    )

    // The measured case: one rule job, which the worker splits into batches of 500 employees.
    const runRuleJob = async (): Promise<number> => {
      const jobId = await enqueue(
        { type: 'rule', ruleId: seeded.everyoneRuleId, from: RULE_JOB_FROM },
        `rule:${seeded.everyoneRuleId}`,
      )
      const started = performance.now()
      await recompute.drain()
      const ms = performance.now() - started
      const batches = await listBatchesOfJob(db, seeded.companyId, jobId)
      const recomputed = batches.reduce((total, batch) => total + idsOf(batch.scope).length, 0)

      if (recomputed !== employeeCount) {
        throw new Error(`the rule job covered ${recomputed} of ${employeeCount} employees`)
      }
      console.log(report('rule job', recomputed, ms, ` (${batchLabel(batches.length)})`))
      return recomputed
    }

    await runRuleJob()

    // The same job again: the batches recompute the same people and write nothing.
    const rowsBeforeRepeat = await assignmentRowCount(db, seeded.companyId)
    await runRuleJob()
    const rowsAfterRepeat = await assignmentRowCount(db, seeded.companyId)
    if (rowsAfterRepeat !== rowsBeforeRepeat) {
      throw new Error(
        `the repeated rule job wrote rows: ${rowsBeforeRepeat} -> ${rowsAfterRepeat} assignments`,
      )
    }
    console.log(`repeat wrote nothing: ${rowsAfterRepeat} assignment rows before and after`)
  } finally {
    await handle.close()
  }
}

await main()
