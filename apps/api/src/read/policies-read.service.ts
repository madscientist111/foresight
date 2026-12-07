/**
 * Reads of the policies in force: one employee on a date, the same for a page of employees, the
 * explanation of one category, the stored history, and who holds a policy. Every answer is scoped
 * to the caller's company and every load is batched: no query per employee anywhere.
 */
import type {
  AssignmentHistory,
  ExplainResponse,
  PoliciesOnDate,
  PolicyHolder,
  PolicyHolderPage,
  PolicyHoldersQuery,
  ResolveRequest,
  ResolveResponse,
} from '@foresight/contracts'
import { notFound, unprocessable } from '../api/errors.js'
import { decodeCursor, toPage, type Cursor } from '../api/list.js'
import type { Db } from '../db/client.js'
import { listChangeHistory } from '../db/queries/assignment_changes.queries.js'
import {
  getCategoryById,
  listCategories,
  listExistingCategoryIds,
} from '../db/queries/categories.queries.js'
import {
  getEmployeeById,
  getEmployeeByUserId,
  listEmployeeIdsPage,
  listEmployees,
  listExistingEmployeeIds,
} from '../db/queries/employees.queries.js'
import { getPolicyById, listPoliciesForCompany } from '../db/queries/policies.queries.js'
import {
  listAssignmentHistory,
  listAssignmentsCoveringDate,
  listPolicyHoldersPage,
} from '../db/queries/policy_assignments.queries.js'
import { listRuleVersionsWithNamesByIds } from '../db/queries/rule_versions.queries.js'
import type { Category, Employee, Policy, PolicyAssignment } from '../db/schema/index.js'
import { buildInput } from '../derive/build.js'
import type { Derive } from '../derive/load.js'
import type { CompanyContext, EmployeeTimeline } from '../derive/types.js'
import type { Clock } from '../lib/clock.js'
import type { IsoDate } from '../lib/dates.js'
import { buildPoliciesOnDate, type Catalogue, type StoredAssignment } from './view.js'

/** Everything one read needs about a set of employees on one date, loaded once. */
export type DayData = {
  date: IsoDate
  today: IsoDate
  catalogue: Catalogue
  ctx: CompanyContext
  timelines: Map<string, EmployeeTimeline>
  storedByEmployee: Map<string, StoredAssignment[]>
}

export type PoliciesReadQueries = {
  employee: {
    getEmployeeById: typeof getEmployeeById
    getEmployeeByUserId: typeof getEmployeeByUserId
    listEmployees: typeof listEmployees
    listEmployeeIdsPage: typeof listEmployeeIdsPage
    listExistingEmployeeIds: typeof listExistingEmployeeIds
  }
  category: {
    getCategoryById: typeof getCategoryById
    listCategories: typeof listCategories
    listExistingCategoryIds: typeof listExistingCategoryIds
  }
  policy: {
    getPolicyById: typeof getPolicyById
    listPoliciesForCompany: typeof listPoliciesForCompany
  }
  assignment: {
    listAssignmentsCoveringDate: typeof listAssignmentsCoveringDate
    listAssignmentHistory: typeof listAssignmentHistory
    listPolicyHoldersPage: typeof listPolicyHoldersPage
  }
  change: { listChangeHistory: typeof listChangeHistory }
  ruleVersion: { listRuleVersionsWithNamesByIds: typeof listRuleVersionsWithNamesByIds }
}

export type PoliciesReadDeps = {
  db: Db
  clock: Clock
  derive: Derive
  queries: PoliciesReadQueries
}

// Code-unit order (never localeCompare) keeps every sort here reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const distinct = <T>(values: readonly T[]): T[] => [...new Set(values)]

const catalogueOf = (categories: readonly Category[], policies: readonly Policy[]): Catalogue => ({
  categories: categories.map(({ id, key, name, cardinality }) => ({
    id,
    key,
    name,
    cardinality,
  })),
  policyNames: new Map(policies.map((policy) => [policy.id, policy.name])),
})

const groupByEmployee = (rows: readonly StoredAssignment[]): Map<string, StoredAssignment[]> => {
  const grouped = new Map<string, StoredAssignment[]>()

  for (const row of rows) {
    const group = grouped.get(row.employeeId)
    if (group === undefined) grouped.set(row.employeeId, [row])
    else group.push(row)
  }

  return grouped
}

const policyNamesOf = (policies: readonly Policy[]): Map<string, string> =>
  new Map(policies.map((policy) => [policy.id, policy.name]))

const nameOf = (names: ReadonlyMap<string, string>, policyId: string): string =>
  names.get(policyId) ?? policyId

/** The cursor value as a string: the holder list sorts on a text column, so it is always one. */
const cursorText = (value: Cursor['value']): string => (typeof value === 'string' ? value : '')

/**
 * The rows a keyset cursor still has to walk past: everything after `(value, id)` in the page's
 * own direction, the id breaking a tie on the sort value exactly as the SQL keyset does.
 */
const afterCursor = <Row extends { employeeId: string }>(
  row: Row,
  sortValueOf: (row: Row) => string,
  cursor: Cursor,
  sortOrder: 'asc' | 'desc',
): boolean => {
  const valueOrder = compareStrings(sortValueOf(row), cursorText(cursor.value))
  const idOrder = compareStrings(row.employeeId, cursor.id)

  return sortOrder === 'asc'
    ? valueOrder > 0 || (valueOrder === 0 && idOrder > 0)
    : valueOrder < 0 || (valueOrder === 0 && idOrder < 0)
}

const compareBySort =
  (sortBy: 'fullName' | 'email', sortOrder: 'asc' | 'desc') =>
  (a: PolicyHolder, b: PolicyHolder): number => {
    const valueOrder = compareStrings(a[sortBy], b[sortBy])
    const idOrder = compareStrings(a.employeeId, b.employeeId)
    const order = valueOrder === 0 ? idOrder : valueOrder

    return sortOrder === 'asc' ? order : -order
  }

const timelineOf = (day: DayData, employeeId: string): EmployeeTimeline => {
  const timeline = day.timelines.get(employeeId)
  // loadDay asks derive for exactly these ids, so an absent timeline would be a broken loader.
  if (timeline === undefined) throw new Error(`no timeline loaded for employee ${employeeId}`)

  return timeline
}

const matchesQuery = (employee: Pick<Employee, 'fullName' | 'email'>, needle: string): boolean =>
  employee.fullName.toLowerCase().includes(needle) || employee.email.toLowerCase().includes(needle)

export const createPoliciesReadService = (deps: PoliciesReadDeps) => {
  const { db, clock, derive, queries } = deps

  const getEmployee = (companyId: string, id: string): Promise<Employee | undefined> =>
    queries.employee.getEmployeeById(db, companyId, id)

  const getCategory = (companyId: string, id: string): Promise<Category | undefined> =>
    queries.category.getCategoryById(db, companyId, id)

  const getPolicy = (companyId: string, id: string): Promise<Policy | undefined> =>
    queries.policy.getPolicyById(db, companyId, id)

  const findOwnEmployee = (companyId: string, userId: string): Promise<Employee | undefined> =>
    queries.employee.getEmployeeByUserId(db, companyId, userId)

  /** Whether the person has a version in force that day; the Resolver's own notion of employed. */
  const isEmployedOn = async (
    companyId: string,
    employeeId: string,
    date: IsoDate = clock.today(),
  ): Promise<boolean> => {
    const [ctx, timeline] = await Promise.all([
      derive.loadCompanyContext(db, companyId),
      derive.loadEmployeeTimeline(db, companyId, employeeId),
    ])

    return buildInput(ctx, timeline, date).employee !== null
  }

  const missingEmployeeIds = async (
    companyId: string,
    ids: readonly string[],
  ): Promise<string[]> => {
    const unique = distinct(ids)
    const existing = new Set(await queries.employee.listExistingEmployeeIds(db, companyId, unique))

    return unique.filter((id) => !existing.has(id))
  }

  const missingCategoryIds = async (
    companyId: string,
    ids: readonly string[],
  ): Promise<string[]> => {
    const unique = distinct(ids)
    const existing = new Set(await queries.category.listExistingCategoryIds(db, companyId, unique))

    return unique.filter((id) => !existing.has(id))
  }

  /** One batch of loads for every employee asked about; the stored rows only when the date is past. */
  const loadDay = async (
    companyId: string,
    employeeIds: readonly string[],
    date: IsoDate,
  ): Promise<DayData> => {
    const today = clock.today()
    const ids = distinct(employeeIds)

    const [categories, policies, ctx, timelines, stored] = await Promise.all([
      queries.category.listCategories(db, companyId),
      queries.policy.listPoliciesForCompany(db, companyId),
      derive.loadCompanyContext(db, companyId),
      derive.loadEmployeeTimelines(db, companyId, ids),
      date <= today
        ? queries.assignment.listAssignmentsCoveringDate(db, companyId, ids, date)
        : Promise.resolve<PolicyAssignment[]>([]),
    ])

    return {
      date,
      today,
      catalogue: catalogueOf(categories, policies),
      ctx,
      timelines,
      storedByEmployee: groupByEmployee(stored),
    }
  }

  const policiesOnMany = async (
    companyId: string,
    employeeIds: readonly string[],
    date: IsoDate,
    opts: { categoryIds?: readonly string[] } = {},
  ): Promise<PoliciesOnDate[]> => {
    const day = await loadDay(companyId, employeeIds, date)
    const categoryIds = opts.categoryIds === undefined ? undefined : new Set(opts.categoryIds)

    return employeeIds.map((employeeId) =>
      buildPoliciesOnDate({
        date,
        today: day.today,
        employeeId,
        catalogue: day.catalogue,
        ctx: day.ctx,
        timeline: timelineOf(day, employeeId),
        stored: day.storedByEmployee.get(employeeId) ?? [],
        categoryIds,
      }),
    )
  }

  const policiesOn = async (
    companyId: string,
    employeeId: string,
    date: IsoDate = clock.today(),
  ): Promise<PoliciesOnDate> => {
    const [body] = await policiesOnMany(companyId, [employeeId], date)
    if (body === undefined) throw new Error(`no policies for employee ${employeeId}`)

    return body
  }

  // The page is over employee ids; the policies of each id are then built from one batch of loads.
  const resolvePage = async (companyId: string, body: ResolveRequest): Promise<ResolveResponse> => {
    const afterId = body.cursor === undefined ? undefined : decodeCursor(body.cursor).id
    const ids = await queries.employee.listEmployeeIdsPage(db, companyId, {
      ids: body.employeeIds,
      afterId,
      limit: body.limit,
    })
    const page = toPage(ids, body.limit, (id) => [null, id])
    const items = await policiesOnMany(companyId, page.items, body.date, {
      categoryIds: body.categoryIds,
    })

    return { items, nextCursor: page.nextCursor }
  }

  const explain = async (
    companyId: string,
    employeeId: string,
    categoryId: string,
    date: IsoDate = clock.today(),
  ): Promise<ExplainResponse> => {
    const [policies] = await policiesOnMany(companyId, [employeeId], date, {
      categoryIds: [categoryId],
    })
    if (policies === undefined) throw new Error(`no policies for employee ${employeeId}`)
    if (!policies.employed) throw unprocessable('not_employed', 'Not employed on that date')

    const [category] = policies.categories
    if (category === undefined) throw notFound('not_found', 'No such category')

    const ruleVersionIds = distinct([
      ...category.reason.policies.flatMap((policy) => policy.ruleVersionIds),
      ...category.reason.candidates.map((candidate) => candidate.ruleVersionId),
    ])
    const [ruleVersions, companyPolicies] = await Promise.all([
      queries.ruleVersion.listRuleVersionsWithNamesByIds(db, companyId, ruleVersionIds),
      queries.policy.listPoliciesForCompany(db, companyId),
    ])
    const names = policyNamesOf(companyPolicies)
    const namedPolicyIds = distinct([
      ...category.policies.map((policy) => policy.policyId),
      ...category.reason.policies.map((policy) => policy.policyId),
      ...category.reason.candidates.map((candidate) => candidate.policyId),
      ...category.reason.blocked,
    ])

    return {
      date,
      employeeId,
      computed: policies.computed,
      category,
      rules: ruleVersions
        .map((row) => ({
          ruleVersionId: row.id,
          ruleId: row.ruleId,
          ruleName: row.ruleName,
          version: row.version,
        }))
        .toSorted((a, b) => compareStrings(a.ruleId, b.ruleId) || a.version - b.version),
      policyNames: Object.fromEntries(namedPolicyIds.map((id) => [id, nameOf(names, id)])),
    }
  }

  const history = async (
    companyId: string,
    employeeId: string,
    categoryId?: string,
  ): Promise<AssignmentHistory> => {
    const [assignments, changes, policies] = await Promise.all([
      queries.assignment.listAssignmentHistory(db, companyId, employeeId, categoryId),
      queries.change.listChangeHistory(db, companyId, employeeId, categoryId),
      queries.policy.listPoliciesForCompany(db, companyId),
    ])
    const names = policyNamesOf(policies)

    return {
      employeeId,
      assignments: assignments.map((row) => ({
        id: row.id,
        categoryId: row.categoryId,
        policyId: row.policyId,
        policyName: nameOf(names, row.policyId),
        validFrom: row.validFrom,
        validTo: row.validTo,
        source: row.source,
        jobId: row.jobId,
      })),
      changes: changes.map((row) => ({
        seq: row.seq,
        categoryId: row.categoryId,
        effectiveDate: row.effectiveDate,
        before: row.before,
        after: row.after,
        createdAt: row.createdAt.toISOString(),
      })),
    }
  }

  const storedHolders = async (
    companyId: string,
    policyId: string,
    date: IsoDate,
    query: PolicyHoldersQuery,
  ): Promise<PolicyHolderPage> => {
    const rows = await queries.assignment.listPolicyHoldersPage(db, companyId, {
      policyId,
      date,
      query: query.query,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      cursor: query.cursor === undefined ? undefined : decodeCursor(query.cursor),
      limit: query.limit,
    })
    const page = toPage(rows, query.limit, (row) => [row.sortKey, row.employeeId])

    return {
      items: page.items.map((row) => ({
        employeeId: row.employeeId,
        fullName: row.fullName,
        email: row.email,
        source: row.source,
        validFrom: row.validFrom,
        validTo: row.validTo,
      })),
      nextCursor: page.nextCursor,
    }
  }

  // Nothing is stored for a future date, so every employee is resolved and the page is cut in
  // memory with the same cursor format the SQL path uses.
  const resolvedHolders = async (
    companyId: string,
    policyId: string,
    date: IsoDate,
    query: PolicyHoldersQuery,
  ): Promise<PolicyHolderPage> => {
    const employees = await queries.employee.listEmployees(db, companyId)
    const views = await policiesOnMany(
      companyId,
      employees.map((employee) => employee.id),
      date,
    )
    const employeeById = new Map(employees.map((employee) => [employee.id, employee]))
    const needle = query.query?.toLowerCase()

    const holders = views.flatMap((view): PolicyHolder[] => {
      if (!view.employed) return []

      const held = view.categories
        .flatMap((category) => category.policies)
        .find((policy) => policy.policyId === policyId)
      const employee = employeeById.get(view.employeeId)
      if (held === undefined || employee === undefined) return []
      if (needle !== undefined && !matchesQuery(employee, needle)) return []

      return [
        {
          employeeId: employee.id,
          fullName: employee.fullName,
          email: employee.email,
          source: held.source,
        },
      ]
    })

    const sortValueOf = (row: PolicyHolder): string => row[query.sortBy]
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor)
    const rows =
      cursor === undefined
        ? holders
        : holders.filter((row) => afterCursor(row, sortValueOf, cursor, query.sortOrder))

    return toPage(
      rows.toSorted(compareBySort(query.sortBy, query.sortOrder)),
      query.limit,
      (row) => [row[query.sortBy], row.employeeId],
    )
  }

  const holders = (
    companyId: string,
    policyId: string,
    query: PolicyHoldersQuery,
  ): Promise<PolicyHolderPage> => {
    const date = query.date ?? clock.today()

    return date <= clock.today()
      ? storedHolders(companyId, policyId, date, query)
      : resolvedHolders(companyId, policyId, date, query)
  }

  return {
    getEmployee,
    getCategory,
    getPolicy,
    findOwnEmployee,
    isEmployedOn,
    missingEmployeeIds,
    missingCategoryIds,
    loadDay,
    policiesOn,
    policiesOnMany,
    resolvePage,
    explain,
    history,
    holders,
  }
}

export type PoliciesReadService = ReturnType<typeof createPoliciesReadService>
