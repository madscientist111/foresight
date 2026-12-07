import type {
  CreateRuleBody,
  EndRuleBody,
  EndRuleResponse,
  RuleDetail,
  RuleDraft,
  RuleListQuery,
  RulePage,
  RulePreviewBody,
  RulePreviewResponse,
  RuleStatus,
  RuleSummary,
  RuleVersionList,
  RuleVersionView,
  RuleVersionWriteBody,
  RuleWriteResponse,
} from '@foresight/contracts'
import { withDbErrors } from '../api/db-errors.js'
import { conflict, unprocessable, type AppError } from '../api/errors.js'
import { decodeCursor, toPage, type Cursor } from '../api/list.js'
import type { Db } from '../db/client.js'
import type { listCategories } from '../db/queries/categories.queries.js'
import type { listDepartmentsPage } from '../db/queries/departments.queries.js'
import type { listCurrentVersionsForEmployees } from '../db/queries/employee_versions.queries.js'
import type { listEmployees } from '../db/queries/employees.queries.js'
import type { listGroupsPage } from '../db/queries/groups.queries.js'
import type { listPoliciesPage } from '../db/queries/policies.queries.js'
import type {
  insertRuleConditionGroup,
  listGroupsForRuleVersions,
} from '../db/queries/rule_condition_groups.queries.js'
import type {
  insertRuleCondition,
  listConditionsForRuleVersions,
} from '../db/queries/rule_conditions.queries.js'
import type {
  insertRuleVersionPolicy,
  listPoliciesForRuleVersions,
} from '../db/queries/rule_version_policies.queries.js'
import type {
  getLatestRuleVersionNumber,
  insertRuleVersion,
  listCurrentRuleVersionsWithNames,
  listCurrentVersionsForRule,
  listCurrentVersionsForRules,
  listLatestVersionNumbers,
  listVersionsForRule,
  supersedeRuleVersions,
} from '../db/queries/rule_versions.queries.js'
import type {
  getRuleById,
  insertRule,
  listRulesPage,
  lockRuleById,
  updateRuleName,
} from '../db/queries/rules.queries.js'
import type { listWorkLocationsPage } from '../db/queries/work_locations.queries.js'
import type {
  Rule,
  RuleCondition as RuleConditionRow,
  RuleConditionGroup as RuleConditionGroupRow,
  RuleVersion as RuleVersionRow,
} from '../db/schema/index.js'
import { inTransaction } from '../db/tx.js'
import type { Executor } from '../db/types.js'
import { NEW_RULE_ID, type DraftVersion, type RuleEdit } from '../derive/draft.js'
import type { Derive } from '../derive/load.js'
import type { CompanyContext } from '../derive/types.js'
import type { Clock } from '../lib/clock.js'
import { inRange, type IsoDate } from '../lib/dates.js'
import { uuidv7 } from '../lib/uuid.js'
import type { ConditionGroup, ConditionValue, RuleVersion } from '../resolver/types.js'
import { jobFrom } from './changed-from.js'
import { fingerprint, type FingerprintRow } from './fingerprint.js'
import { ruleJob } from './jobs.js'
import type { RecordChange } from './record-change.js'
import { computeRulePreview, firstTie, type RulePreviewResult } from './rule-preview.js'
import {
  toDraftVersion,
  validateRuleDraft,
  type DraftProblem,
  type DraftReferences,
} from './rule-validate.js'
import { spliceRange, splicedChangedFrom, type DateRange } from './splice.js'

export type RuleServiceDeps = {
  db: Db
  clock: Clock
  derive: Derive
  recordChange: RecordChange
  ruleQueries: {
    insertRule: typeof insertRule
    getRuleById: typeof getRuleById
    lockRuleById: typeof lockRuleById
    updateRuleName: typeof updateRuleName
    listRulesPage: typeof listRulesPage
  }
  ruleVersionQueries: {
    insertRuleVersion: typeof insertRuleVersion
    supersedeRuleVersions: typeof supersedeRuleVersions
    listCurrentVersionsForRule: typeof listCurrentVersionsForRule
    listCurrentVersionsForRules: typeof listCurrentVersionsForRules
    listCurrentRuleVersionsWithNames: typeof listCurrentRuleVersionsWithNames
    listVersionsForRule: typeof listVersionsForRule
    getLatestRuleVersionNumber: typeof getLatestRuleVersionNumber
    listLatestVersionNumbers: typeof listLatestVersionNumbers
  }
  ruleVersionPolicyQueries: {
    insertRuleVersionPolicy: typeof insertRuleVersionPolicy
    listPoliciesForRuleVersions: typeof listPoliciesForRuleVersions
  }
  ruleConditionGroupQueries: {
    insertRuleConditionGroup: typeof insertRuleConditionGroup
    listGroupsForRuleVersions: typeof listGroupsForRuleVersions
  }
  ruleConditionQueries: {
    insertRuleCondition: typeof insertRuleCondition
    listConditionsForRuleVersions: typeof listConditionsForRuleVersions
  }
  employeeQueries: { listEmployees: typeof listEmployees }
  employeeVersionQueries: {
    listCurrentVersionsForEmployees: typeof listCurrentVersionsForEmployees
  }
  referenceQueries: {
    listDepartmentsPage: typeof listDepartmentsPage
    listWorkLocationsPage: typeof listWorkLocationsPage
    listGroupsPage: typeof listGroupsPage
    listPoliciesPage: typeof listPoliciesPage
    listCategories: typeof listCategories
  }
}

/** Who gets the credit for a write in the audit trail. */
export type RuleActor = { id: string }

/** What a version insert writes: the range, the content and the number it gets. */
type VersionSpec = {
  ruleId: string
  version: number
  range: DateRange
  priority: number | null
  policyIds: readonly string[]
  groups: readonly ConditionGroup[]
}

type WriteContext = { companyId: string; actor: RuleActor; now: Date }

// Reference lists are read whole: a page this size is far above any company's reference data, and
// the loop still reads everything when it is not.
const REFERENCE_PAGE = 500

const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const compareNumbers = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1)

const distinctSorted = (values: readonly string[]): string[] =>
  [...new Set(values)].toSorted(compareStrings)

const groupBy = <Row>(rows: readonly Row[], keyOf: (row: Row) => string): Map<string, Row[]> => {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [row])
    else group.push(row)
  }
  return groups
}

/** Every row of a (name, id) keyset list, page after page. */
const allPages = async <R extends { name: string; id: string }>(
  fetchPage: (cursor: Cursor | undefined) => Promise<R[]>,
): Promise<R[]> => {
  const rows: R[] = []
  let cursor: Cursor | undefined

  for (;;) {
    const page = await fetchPage(cursor)
    rows.push(...page)
    const last = page.at(-1)
    if (page.length < REFERENCE_PAGE || last === undefined) return rows
    cursor = { value: last.name, id: last.id }
  }
}

// What the preview signs and the write re-signs: absent optional fields count as null, so a
// client that omits them and one that sends null get the same fingerprint.
const normalisedDraft = (draft: RuleDraft): RuleDraft => ({
  ...draft,
  validTo: draft.validTo ?? null,
  priority: draft.priority ?? null,
})

const draftSigned = (ruleId: string | null, draft: RuleDraft): Record<string, unknown> => ({
  ruleId,
  draft: normalisedDraft(draft),
})

const endSigned = (ruleId: string, validTo: IsoDate): Record<string, unknown> => ({
  ruleId,
  end: { validTo },
})

const rowsOf = (
  table: string,
  rows: readonly { id: string; recordedAt: Date; supersededAt: Date | null }[],
): FingerprintRow[] =>
  rows.map((row) => ({
    table,
    id: row.id,
    recordedAt: row.recordedAt,
    supersededAt: row.supersededAt,
  }))

const stalePreviewError = (): AppError =>
  conflict(
    'stale_preview',
    'an input changed since the preview: preview again and send its fingerprint',
  )

const versionConflictError = (): AppError =>
  conflict(
    'version_conflict',
    'the rule has a newer version than the one this save started from: reload it and try again',
  )

const nothingToEndError = (): AppError =>
  unprocessable('nothing_to_end', 'no current version of the rule reaches that date')

const firstJobOf = (jobIds: readonly string[]): string => {
  const [jobId] = jobIds
  if (jobId === undefined) throw new Error('a rule write queued no job')
  return jobId
}

// What makes two versions of a rule the same rule on a day: Recompute starts where it differs.
const contentOf = (version: {
  priority: number | null
  policies: readonly { policyId: string }[]
  groups: readonly ConditionGroup[]
}): unknown => ({
  priority: version.priority,
  policyIds: distinctSorted(version.policies.map((policy) => policy.policyId)),
  groups: version.groups,
})

const statusOf = (versions: readonly DateRange[], today: IsoDate): RuleStatus => {
  if (versions.some((version) => inRange(today, version.validFrom, version.validTo))) return 'live'
  if (versions.some((version) => version.validFrom > today)) return 'scheduled'
  return 'ended'
}

const isConditionValue = (value: unknown): value is ConditionValue =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

const GROUP_KIND_ORDER: Record<ConditionGroup['kind'], number> = { include: 0, exclude: 1 }

// Include and exclude groups are numbered separately from 0, so the kind orders them first.
const byGroupOrder = (a: RuleConditionGroupRow, b: RuleConditionGroupRow): number =>
  compareNumbers(GROUP_KIND_ORDER[a.kind], GROUP_KIND_ORDER[b.kind]) ||
  compareNumbers(a.position, b.position) ||
  compareStrings(a.id, b.id)

const byConditionOrder = (a: RuleConditionRow, b: RuleConditionRow): number =>
  compareNumbers(a.position, b.position) || compareStrings(a.id, b.id)

const byVersionNumber = (a: RuleVersionRow, b: RuleVersionRow): number =>
  compareNumbers(a.version, b.version) || compareStrings(a.id, b.id)

// One page of a reference list, archived rows included: an id that once existed is still a known id.
const referencePage = (cursor: Cursor | undefined) => ({
  query: undefined,
  includeArchived: true,
  sortOrder: 'asc' as const,
  cursor,
  limit: REFERENCE_PAGE,
})

const versionEdit = (ruleId: string, draft: RuleDraft, version: DraftVersion): RuleEdit => ({
  kind: 'version',
  ruleId,
  ruleName: draft.name,
  draft: version,
})

const refuseTie = (result: RulePreviewResult): void => {
  const tie = firstTie(result.overlaps)
  if (tie === undefined) return
  throw unprocessable(
    'priority_required',
    `ties with rule "${tie.ruleName}" (${tie.ruleId}) for ${tie.count} employee(s): set a priority`,
  )
}

// The loaded context version a stored row stands for; both were read in the same transaction.
const sourceLookup = (ctx: CompanyContext) => {
  const byId = new Map(ctx.ruleVersions.map((version) => [version.ruleVersionId, version]))
  return (row: RuleVersionRow): RuleVersion => {
    const version = byId.get(row.id)
    if (version === undefined) throw new Error(`rule version ${row.id} is not in the context`)
    return version
  }
}

/**
 * Rules: preview, create, a new version, ending a rule, and the reads. Every write locks what it
 * changes, re-runs the preview inside its transaction (a changed input is a 409, never a silent
 * overwrite), supersedes instead of editing, and records one event and one `rule:` job.
 */
export const createRuleService = (deps: RuleServiceDeps) => {
  const { db, clock } = deps

  const getRule = (companyId: string, id: string): Promise<Rule | undefined> =>
    deps.ruleQueries.getRuleById(db, companyId, id)

  /** Every id a draft may name, and every policy and category with what validation needs. */
  const loadReferences = async (companyId: string, ex: Executor = db): Promise<DraftReferences> => {
    const [departments, workLocations, groups, policies, categories, employees] = await Promise.all(
      [
        allPages((cursor) =>
          deps.referenceQueries.listDepartmentsPage(ex, companyId, referencePage(cursor)),
        ),
        allPages((cursor) =>
          deps.referenceQueries.listWorkLocationsPage(ex, companyId, {
            ...referencePage(cursor),
            country: undefined,
          }),
        ),
        allPages((cursor) =>
          deps.referenceQueries.listGroupsPage(ex, companyId, referencePage(cursor)),
        ),
        allPages((cursor) =>
          deps.referenceQueries.listPoliciesPage(ex, companyId, {
            ...referencePage(cursor),
            categoryId: undefined,
          }),
        ),
        deps.referenceQueries.listCategories(ex, companyId),
        deps.employeeQueries.listEmployees(ex, companyId),
      ],
    )

    return {
      departmentIds: new Set(departments.map((row) => row.id)),
      workLocationIds: new Set(workLocations.map((row) => row.id)),
      groupIds: new Set(groups.map((row) => row.id)),
      employeeIds: new Set(employees.map((row) => row.id)),
      policies: new Map(
        policies.map((row) => [
          row.id,
          { categoryId: row.categoryId, archived: row.archivedAt !== null },
        ]),
      ),
      categories: new Map(categories.map((row) => [row.id, { cardinality: row.cardinality }])),
    }
  }

  /** The draft's problem, if it has one: the route's eligibility check refuses it with a 422. */
  const draftProblem = async (companyId: string, draft: RuleDraft): Promise<DraftProblem | null> =>
    validateRuleDraft(draft, await loadReferences(companyId))

  /** Whether some current version of the rule is still live on or after `validTo`. */
  const hasVersionToEnd = async (
    companyId: string,
    ruleId: string,
    validTo: IsoDate,
  ): Promise<boolean> =>
    (await deps.ruleVersionQueries.listCurrentVersionsForRule(db, companyId, ruleId)).some(
      (version) => version.validTo === null || version.validTo > validTo,
    )

  // The whole company, loaded in a fixed number of batched queries whatever its size.
  const runPreview = async (
    ex: Executor,
    companyId: string,
    edit: RuleEdit,
    today: IsoDate,
  ): Promise<{ ctx: CompanyContext; result: RulePreviewResult }> => {
    const employeeIds = (await deps.employeeQueries.listEmployees(ex, companyId)).map(
      (row) => row.id,
    )
    const [ctx, timelines, versionRows, ruleVersionRows] = await Promise.all([
      deps.derive.loadCompanyContext(ex, companyId),
      deps.derive.loadEmployeeTimelines(ex, companyId, employeeIds),
      deps.employeeVersionQueries.listCurrentVersionsForEmployees(ex, companyId, employeeIds),
      deps.ruleVersionQueries.listCurrentRuleVersionsWithNames(ex, companyId),
    ])
    const versionRowsByEmployee = groupBy(versionRows, (row) => row.employeeId)

    const employees = [...timelines.values()].map((timeline) => ({
      timeline,
      versionRows: rowsOf(
        'employee_versions',
        versionRowsByEmployee.get(timeline.employeeId) ?? [],
      ),
    }))
    const result = computeRulePreview({
      ctx,
      edit,
      employees,
      ruleVersionRows: ruleVersionRows.map((row) => ({
        table: 'rule_versions',
        id: row.id,
        recordedAt: row.recordedAt,
        supersededAt: row.supersededAt,
        ruleId: row.ruleId,
      })),
      today,
    })

    return { ctx, result }
  }

  const preview = async (
    companyId: string,
    body: RulePreviewBody,
  ): Promise<RulePreviewResponse> => {
    const today = clock.today()

    const { edit, signed } =
      'end' in body
        ? {
            edit: { kind: 'end', ruleId: body.ruleId, validTo: body.end.validTo } as const,
            signed: endSigned(body.ruleId, body.end.validTo),
          }
        : {
            edit: versionEdit(
              body.ruleId ?? NEW_RULE_ID,
              body.draft,
              toDraftVersion(body.draft, await loadReferences(companyId)),
            ),
            signed: draftSigned(body.ruleId ?? null, body.draft),
          }

    const { result } = await runPreview(db, companyId, edit, today)

    return {
      evaluatedOn: result.evaluatedOn,
      matchCount: result.matchCount,
      changes: result.changes,
      overlaps: result.overlaps,
      warnings: result.warnings,
      fingerprint: fingerprint(signed, result.rowsRead),
    }
  }

  // The save's own preview, recomputed with the transaction: it must sign to what the client saw.
  const checkedPreview = async (
    tx: Executor,
    companyId: string,
    input: { edit: RuleEdit; signed: Record<string, unknown>; fingerprint: string; today: IsoDate },
  ): Promise<{ ctx: CompanyContext; result: RulePreviewResult }> => {
    const previewed = await runPreview(tx, companyId, input.edit, input.today)
    if (fingerprint(input.signed, previewed.result.rowsRead) !== input.fingerprint) {
      throw stalePreviewError()
    }
    return previewed
  }

  const insertVersion = async (
    tx: Executor,
    write: WriteContext,
    spec: VersionSpec,
  ): Promise<RuleVersionRow> => {
    const { companyId, now } = write
    const row = await deps.ruleVersionQueries.insertRuleVersion(tx, companyId, {
      id: uuidv7(),
      ruleId: spec.ruleId,
      version: spec.version,
      validFrom: spec.range.validFrom,
      validTo: spec.range.validTo,
      priority: spec.priority,
      recordedAt: now,
      supersededAt: null,
      createdBy: write.actor.id,
      createdAt: now,
      updatedAt: now,
    })

    for (const policyId of spec.policyIds) {
      await deps.ruleVersionPolicyQueries.insertRuleVersionPolicy(tx, companyId, {
        ruleVersionId: row.id,
        policyId,
        createdAt: now,
        updatedAt: now,
      })
    }

    // Include and exclude groups are each numbered from 0, like the builders write them.
    const nextPosition = { include: 0, exclude: 0 }
    for (const group of spec.groups) {
      const position = nextPosition[group.kind]
      nextPosition[group.kind] = position + 1
      const groupRow = await deps.ruleConditionGroupQueries.insertRuleConditionGroup(
        tx,
        companyId,
        {
          id: uuidv7(),
          ruleVersionId: row.id,
          kind: group.kind,
          position,
          createdAt: now,
          updatedAt: now,
        },
      )
      for (const [conditionPosition, condition] of group.conditions.entries()) {
        await deps.ruleConditionQueries.insertRuleCondition(tx, companyId, {
          id: uuidv7(),
          groupId: groupRow.id,
          ruleVersionId: row.id,
          field: condition.field,
          operator: condition.operator,
          values: [...condition.values],
          position: conditionPosition,
          createdAt: now,
          updatedAt: now,
        })
      }
    }

    return row
  }

  /** The response and audit shape of stored version rows, in the order given. */
  const viewsOf = async (
    ex: Executor,
    companyId: string,
    rows: readonly RuleVersionRow[],
  ): Promise<RuleVersionView[]> => {
    const ids = rows.map((row) => row.id)
    const [policies, groups, conditions] = await Promise.all([
      deps.ruleVersionPolicyQueries.listPoliciesForRuleVersions(ex, companyId, ids),
      deps.ruleConditionGroupQueries.listGroupsForRuleVersions(ex, companyId, ids),
      deps.ruleConditionQueries.listConditionsForRuleVersions(ex, companyId, ids),
    ])
    const policiesByVersion = groupBy(policies, (row) => row.ruleVersionId)
    const groupsByVersion = groupBy(groups, (row) => row.ruleVersionId)
    const conditionsByGroup = groupBy(conditions, (row) => row.groupId)

    return rows.map((row) => ({
      id: row.id,
      ruleId: row.ruleId,
      version: row.version,
      validFrom: row.validFrom,
      validTo: row.validTo,
      priority: row.priority,
      policyIds: distinctSorted((policiesByVersion.get(row.id) ?? []).map((p) => p.policyId)),
      groups: (groupsByVersion.get(row.id) ?? []).toSorted(byGroupOrder).map((group) => ({
        kind: group.kind,
        conditions: (conditionsByGroup.get(group.id) ?? [])
          .toSorted(byConditionOrder)
          .map((condition) => ({
            field: condition.field,
            operator: condition.operator,
            values: condition.values.filter(isConditionValue),
          })),
      })),
      recordedAt: row.recordedAt.toISOString(),
      supersededAt: row.supersededAt === null ? null : row.supersededAt.toISOString(),
    }))
  }

  const lockRule = async (tx: Executor, companyId: string, ruleId: string): Promise<Rule> => {
    const rule = await deps.ruleQueries.lockRuleById(tx, companyId, ruleId)
    // The pipeline loaded it; rules are never deleted, so this only fails on a broken database.
    if (rule === undefined) throw new Error(`rule ${ruleId} vanished inside its own write`)
    return rule
  }

  const create = async (input: {
    companyId: string
    actor: RuleActor
    body: CreateRuleBody
  }): Promise<RuleWriteResponse> => {
    const { companyId, actor, body } = input
    const now = clock.now()
    const today = clock.today()
    const write: WriteContext = { companyId, actor, now }

    return withDbErrors(() =>
      inTransaction(db, async (tx) => {
        const version = toDraftVersion(body.draft, await loadReferences(companyId, tx))
        const { result } = await checkedPreview(tx, companyId, {
          edit: versionEdit(NEW_RULE_ID, body.draft, version),
          signed: draftSigned(null, body.draft),
          fingerprint: body.fingerprint,
          today,
        })
        refuseTie(result)

        const rule = await deps.ruleQueries.insertRule(tx, companyId, {
          id: uuidv7(),
          name: body.draft.name,
          createdAt: now,
          updatedAt: now,
        })
        const row = await insertVersion(tx, write, {
          ruleId: rule.id,
          version: 1,
          range: { validFrom: version.validFrom, validTo: version.validTo },
          priority: version.priority,
          policyIds: version.policies.map((policy) => policy.policyId),
          groups: version.groups,
        })

        const { jobIds } = await deps.recordChange(tx, companyId, {
          actor,
          entityType: 'rule',
          entityId: rule.id,
          action: 'rule.created',
          before: null,
          after: { name: rule.name, versions: await viewsOf(tx, companyId, [row]) },
          jobs: [ruleJob(rule.id, jobFrom([version.validFrom], today))],
          now,
        })

        return { ruleId: rule.id, versionId: row.id, jobId: firstJobOf(jobIds) }
      }),
    )
  }

  // The pieces a splice keeps alive, copied from the version they were cut from and numbered on
  // from `latest`.
  const insertPieces = async (
    tx: Executor,
    write: WriteContext,
    input: {
      ruleId: string
      latest: number
      pieces: readonly { source: RuleVersionRow; validFrom: IsoDate; validTo: IsoDate | null }[]
      sourceOf: (row: RuleVersionRow) => RuleVersion
    },
  ): Promise<RuleVersionRow[]> => {
    const inserted: RuleVersionRow[] = []
    for (const [index, piece] of input.pieces.entries()) {
      const source = input.sourceOf(piece.source)
      inserted.push(
        await insertVersion(tx, write, {
          ruleId: input.ruleId,
          version: input.latest + index + 1,
          range: { validFrom: piece.validFrom, validTo: piece.validTo },
          priority: source.priority,
          policyIds: source.policies.map((policy) => policy.policyId),
          groups: source.groups,
        }),
      )
    }
    return inserted
  }

  const saveVersion = async (input: {
    companyId: string
    actor: RuleActor
    ruleId: string
    body: RuleVersionWriteBody
  }): Promise<RuleWriteResponse> => {
    const { companyId, actor, body } = input
    const now = clock.now()
    const today = clock.today()
    const write: WriteContext = { companyId, actor, now }

    return withDbErrors(() =>
      inTransaction(db, async (tx) => {
        const rule = await lockRule(tx, companyId, input.ruleId)
        const latest = await deps.ruleVersionQueries.getLatestRuleVersionNumber(
          tx,
          companyId,
          rule.id,
        )
        if (latest !== body.expectedVersion) throw versionConflictError()

        const version = toDraftVersion(body.draft, await loadReferences(companyId, tx))
        const { ctx, result } = await checkedPreview(tx, companyId, {
          edit: versionEdit(rule.id, body.draft, version),
          signed: draftSigned(rule.id, body.draft),
          fingerprint: body.fingerprint,
          today,
        })
        refuseTie(result)

        const range: DateRange = { validFrom: version.validFrom, validTo: version.validTo }
        const current = await deps.ruleVersionQueries.listCurrentVersionsForRule(
          tx,
          companyId,
          rule.id,
        )
        const splice = spliceRange(current, range)
        const sourceOf = sourceLookup(ctx)
        const before = await viewsOf(tx, companyId, splice.supersede)

        await deps.ruleVersionQueries.supersedeRuleVersions(
          tx,
          companyId,
          splice.supersede.map((row) => row.id),
          now,
        )
        const pieces = await insertPieces(tx, write, {
          ruleId: rule.id,
          latest,
          pieces: splice.pieces,
          sourceOf,
        })
        // Numbered last, so `latestVersion` always names the version HR saved.
        const saved = await insertVersion(tx, write, {
          ruleId: rule.id,
          version: latest + splice.pieces.length + 1,
          range,
          priority: version.priority,
          policyIds: version.policies.map((policy) => policy.policyId),
          groups: version.groups,
        })
        if (body.draft.name !== rule.name) {
          await deps.ruleQueries.updateRuleName(tx, companyId, rule.id, body.draft.name, now)
        }

        const from = splicedChangedFrom(splice, { ...range, content: contentOf(version) }, (row) =>
          contentOf(sourceOf(row)),
        )
        const { jobIds } = await deps.recordChange(tx, companyId, {
          actor,
          entityType: 'rule',
          entityId: rule.id,
          action: 'rule.version_saved',
          before: { name: rule.name, versions: before },
          after: {
            name: body.draft.name,
            versions: await viewsOf(tx, companyId, [...pieces, saved]),
          },
          jobs: [ruleJob(rule.id, jobFrom([from], today))],
          now,
        })

        return { ruleId: rule.id, versionId: saved.id, jobId: firstJobOf(jobIds) }
      }),
    )
  }

  const end = async (input: {
    companyId: string
    actor: RuleActor
    ruleId: string
    body: EndRuleBody
  }): Promise<EndRuleResponse> => {
    const { companyId, actor, body } = input
    const now = clock.now()
    const today = clock.today()
    const write: WriteContext = { companyId, actor, now }

    return withDbErrors(() =>
      inTransaction(db, async (tx) => {
        const rule = await lockRule(tx, companyId, input.ruleId)
        const { ctx } = await checkedPreview(tx, companyId, {
          edit: { kind: 'end', ruleId: rule.id, validTo: body.validTo },
          signed: endSigned(rule.id, body.validTo),
          fingerprint: body.fingerprint,
          today,
        })

        const current = await deps.ruleVersionQueries.listCurrentVersionsForRule(
          tx,
          companyId,
          rule.id,
        )
        const splice = spliceRange(current, { validFrom: body.validTo, validTo: null })
        const lastSuperseded = splice.supersede.at(-1)
        if (lastSuperseded === undefined) throw nothingToEndError()

        const latest = await deps.ruleVersionQueries.getLatestRuleVersionNumber(
          tx,
          companyId,
          rule.id,
        )
        const sourceOf = sourceLookup(ctx)
        const before = await viewsOf(tx, companyId, splice.supersede)

        await deps.ruleVersionQueries.supersedeRuleVersions(
          tx,
          companyId,
          splice.supersede.map((row) => row.id),
          now,
        )
        const pieces = await insertPieces(tx, write, {
          ruleId: rule.id,
          latest,
          pieces: splice.pieces,
          sourceOf,
        })

        const from = splicedChangedFrom(splice, null, (row) => contentOf(sourceOf(row)))
        const { jobIds } = await deps.recordChange(tx, companyId, {
          actor,
          entityType: 'rule',
          entityId: rule.id,
          action: 'rule.ended',
          before: { name: rule.name, versions: before },
          after: { name: rule.name, versions: await viewsOf(tx, companyId, pieces) },
          jobs: [ruleJob(rule.id, jobFrom([from], today))],
          now,
        })

        const head = pieces.find((piece) => piece.validTo === body.validTo)

        return { versionId: (head ?? lastSuperseded).id, jobId: firstJobOf(jobIds) }
      }),
    )
  }

  const list = async (companyId: string, query: RuleListQuery): Promise<RulePage> => {
    const today = clock.today()
    const rows = await deps.ruleQueries.listRulesPage(db, companyId, {
      query: query.query,
      categoryId: query.categoryId,
      policyId: query.policyId,
      status: query.status,
      today,
      sortOrder: query.sortOrder,
      cursor: query.cursor === undefined ? undefined : decodeCursor(query.cursor, 'string'),
      limit: query.limit + 1,
    })
    const page = toPage(rows, query.limit, (row) => [row.name, row.id])
    const ruleIds = page.items.map((row) => row.id)

    const [versions, latest] = await Promise.all([
      deps.ruleVersionQueries.listCurrentVersionsForRules(db, companyId, ruleIds),
      deps.ruleVersionQueries.listLatestVersionNumbers(db, companyId, ruleIds),
    ])
    const policies = await deps.ruleVersionPolicyQueries.listPoliciesForRuleVersions(
      db,
      companyId,
      versions.map((row) => row.id),
    )
    const versionsByRule = groupBy(versions, (row) => row.ruleId)
    const latestByRule = new Map(latest.map((row) => [row.ruleId, row.latest]))
    const ruleOfVersion = new Map(versions.map((row) => [row.id, row.ruleId]))
    const policiesByRule = groupBy(policies, (row) => ruleOfVersion.get(row.ruleVersionId) ?? '')

    const items = page.items.map((row): RuleSummary => ({
      id: row.id,
      name: row.name,
      latestVersion: latestByRule.get(row.id) ?? 0,
      status: statusOf(versionsByRule.get(row.id) ?? [], today),
      policyIds: distinctSorted((policiesByRule.get(row.id) ?? []).map((p) => p.policyId)),
    }))

    return { items, nextCursor: page.nextCursor }
  }

  const detail = async (companyId: string, rule: Rule): Promise<RuleDetail> => {
    const [current, latest] = await Promise.all([
      deps.ruleVersionQueries.listCurrentVersionsForRule(db, companyId, rule.id),
      deps.ruleVersionQueries.getLatestRuleVersionNumber(db, companyId, rule.id),
    ])

    return {
      id: rule.id,
      name: rule.name,
      latestVersion: latest,
      status: statusOf(current, clock.today()),
      versions: await viewsOf(db, companyId, current),
    }
  }

  const versions = async (
    companyId: string,
    rule: Rule,
    includeSuperseded: boolean,
  ): Promise<RuleVersionList> => {
    const rows = includeSuperseded
      ? await deps.ruleVersionQueries.listVersionsForRule(db, companyId, rule.id)
      : (await deps.ruleVersionQueries.listCurrentVersionsForRule(db, companyId, rule.id)).toSorted(
          byVersionNumber,
        )

    return { items: await viewsOf(db, companyId, rows) }
  }

  return {
    getRule,
    loadReferences,
    draftProblem,
    hasVersionToEnd,
    preview,
    create,
    saveVersion,
    end,
    list,
    detail,
    versions,
  }
}

export type RuleService = ReturnType<typeof createRuleService>
