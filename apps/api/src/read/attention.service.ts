/**
 * The attention report: what needs an HR decision today — categories nobody covers, people sitting
 * on a default, arbitrary winners, pins that no longer do anything, and jobs that failed.
 */
import type {
  AttentionEntry,
  AttentionPolicyEntry,
  AttentionReport,
  CategoryView,
  FailedJob,
  StalePin,
} from '@foresight/contracts'
import type { Db } from '../db/client.js'
import { listEmployees } from '../db/queries/employees.queries.js'
import { listFailedJobs } from '../db/queries/recompute_jobs.queries.js'
import type { Employee } from '../db/schema/index.js'
import type { Clock } from '../lib/clock.js'
import type { IsoDate } from '../lib/dates.js'
import type { PoliciesReadService } from './policies-read.service.js'
import { buildPoliciesOnDate, stalePins, type Catalogue } from './view.js'

export type AttentionQueries = {
  employee: { listEmployees: typeof listEmployees }
  job: { listFailedJobs: typeof listFailedJobs }
}

export type AttentionDeps = {
  db: Db
  clock: Clock
  policiesRead: PoliciesReadService
  queries: AttentionQueries
}

const nameOf = (catalogue: Catalogue, policyId: string): string =>
  catalogue.policyNames.get(policyId) ?? policyId

const firstPolicyId = (view: CategoryView): string | undefined => view.policies[0]?.policyId

const gapEntry = (employee: Employee, view: CategoryView): AttentionEntry => ({
  employeeId: employee.id,
  fullName: employee.fullName,
  categoryId: view.categoryId,
  categoryName: view.name,
})

const policyEntry = (
  employee: Employee,
  view: CategoryView,
  policyId: string,
  catalogue: Catalogue,
): AttentionPolicyEntry => ({
  employeeId: employee.id,
  fullName: employee.fullName,
  categoryId: view.categoryId,
  categoryName: view.name,
  policyId,
  policyName: nameOf(catalogue, policyId),
})

const failedJobOf = (row: {
  id: string
  error: string | null
  finishedAt: Date | null
}): FailedJob => ({
  id: row.id,
  error: row.error,
  finishedAt: row.finishedAt === null ? null : row.finishedAt.toISOString(),
})

export const createAttentionService = (deps: AttentionDeps) => {
  const { db, clock, policiesRead, queries } = deps

  const report = async (companyId: string, date?: IsoDate): Promise<AttentionReport> => {
    const day = date ?? clock.today()
    const employees = await queries.employee.listEmployees(db, companyId)
    const [data, failedJobs] = await Promise.all([
      policiesRead.loadDay(
        companyId,
        employees.map((employee) => employee.id),
        day,
      ),
      queries.job.listFailedJobs(db, companyId),
    ])

    const gaps: AttentionEntry[] = []
    const onDefault: AttentionPolicyEntry[] = []
    const arbitraryWinners: AttentionPolicyEntry[] = []
    const pins: StalePin[] = []

    // listEmployees already orders by full name then id, which is the report's order too.
    for (const employee of employees) {
      const timeline = data.timelines.get(employee.id)
      if (timeline === undefined) throw new Error(`no timeline loaded for employee ${employee.id}`)

      const view = buildPoliciesOnDate({
        date: day,
        today: data.today,
        employeeId: employee.id,
        catalogue: data.catalogue,
        ctx: data.ctx,
        timeline,
        stored: data.storedByEmployee.get(employee.id) ?? [],
      })
      if (!view.employed) continue

      const namesByCategory = new Map(
        view.categories.map((category) => [category.categoryId, category.name]),
      )

      for (const category of view.categories) {
        const policyId = firstPolicyId(category)

        if (category.outcome === 'gap') gaps.push(gapEntry(employee, category))
        if (category.outcome === 'default' && policyId !== undefined) {
          onDefault.push(policyEntry(employee, category, policyId, data.catalogue))
        }
        if (category.reason.winnerIsArbitrary && policyId !== undefined) {
          arbitraryWinners.push(policyEntry(employee, category, policyId, data.catalogue))
        }
      }

      for (const pin of stalePins(data.ctx, timeline, day)) {
        pins.push({
          overrideId: pin.overrideId,
          employeeId: employee.id,
          fullName: employee.fullName,
          categoryId: pin.categoryId,
          categoryName: namesByCategory.get(pin.categoryId) ?? pin.categoryId,
          policyId: pin.policyId,
          policyName: nameOf(data.catalogue, pin.policyId),
        })
      }
    }

    return {
      date: day,
      gaps,
      onDefault,
      arbitraryWinners,
      stalePins: pins,
      failedJobs: failedJobs.map(failedJobOf),
      counts: {
        gaps: gaps.length,
        onDefault: onDefault.length,
        arbitraryWinners: arbitraryWinners.length,
        stalePins: pins.length,
        failedJobs: failedJobs.length,
      },
    }
  }

  return { report }
}

export type AttentionService = ReturnType<typeof createAttentionService>
