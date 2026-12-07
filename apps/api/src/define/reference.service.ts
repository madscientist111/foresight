import type {
  Category as CategoryResponse,
  CategoryListQuery,
  CategoryPage,
  CreateCategory,
  CreateDepartment,
  CreateGroup,
  CreatePolicy,
  CreateWorkLocation,
  Department as DepartmentResponse,
  DepartmentListQuery,
  DepartmentPage,
  Group as GroupResponse,
  GroupListQuery,
  GroupPage,
  Policy as PolicyResponse,
  PolicyListQuery,
  PolicyPage,
  RuleField as RuleFieldResponse,
  RuleFieldList,
  WorkLocation as WorkLocationResponse,
  WorkLocationListQuery,
  WorkLocationPage,
} from '@foresight/contracts'
import { withDbErrors } from '../api/db-errors.js'
import { conflict, notFound, unprocessable } from '../api/errors.js'
import { decodeCursor, toPage, type CursorValue } from '../api/list.js'
import type { Db } from '../db/client.js'
import type {
  getCategoryById,
  insertCategory,
  listCategoriesPage,
} from '../db/queries/categories.queries.js'
import type {
  archiveDepartment,
  getDepartmentById,
  insertDepartment,
  listDepartmentsPage,
} from '../db/queries/departments.queries.js'
import type {
  archiveGroup,
  getGroupById,
  insertGroup,
  listGroupsPage,
} from '../db/queries/groups.queries.js'
import type {
  archivePolicy,
  getPolicyById,
  insertPolicy,
  isPolicyInUse,
  listPoliciesPage,
} from '../db/queries/policies.queries.js'
import type {
  archiveWorkLocation,
  getWorkLocationById,
  insertWorkLocation,
  listWorkLocationsPage,
} from '../db/queries/work_locations.queries.js'
import type {
  Category as CategoryRow,
  Department as DepartmentRow,
  Group as GroupRow,
  Policy as PolicyRow,
  WorkLocation as WorkLocationRow,
} from '../db/schema/index.js'
import type { Executor } from '../db/types.js'
import type { RecordChange } from '../define/record-change.js'
import { inTransaction } from '../db/tx.js'
import type { Clock } from '../lib/clock.js'
import { uuidv7 } from '../lib/uuid.js'
import { FIELD_CATALOGUE } from '../resolver/fields.js'

/** Who gets the credit for a write in the audit trail. */
export type ReferenceActor = { id: string }

export type ReferenceServiceDeps = {
  db: Db
  clock: Clock
  recordChange: RecordChange
  departmentQueries: {
    insertDepartment: typeof insertDepartment
    getDepartmentById: typeof getDepartmentById
    listDepartmentsPage: typeof listDepartmentsPage
    archiveDepartment: typeof archiveDepartment
  }
  workLocationQueries: {
    insertWorkLocation: typeof insertWorkLocation
    getWorkLocationById: typeof getWorkLocationById
    listWorkLocationsPage: typeof listWorkLocationsPage
    archiveWorkLocation: typeof archiveWorkLocation
  }
  groupQueries: {
    insertGroup: typeof insertGroup
    getGroupById: typeof getGroupById
    listGroupsPage: typeof listGroupsPage
    archiveGroup: typeof archiveGroup
  }
  categoryQueries: {
    insertCategory: typeof insertCategory
    getCategoryById: typeof getCategoryById
    listCategoriesPage: typeof listCategoriesPage
  }
  policyQueries: {
    insertPolicy: typeof insertPolicy
    getPolicyById: typeof getPolicyById
    listPoliciesPage: typeof listPoliciesPage
    archivePolicy: typeof archivePolicy
    isPolicyInUse: typeof isPolicyInUse
  }
}

type CreateInput<B> = { companyId: string; actor: ReferenceActor; body: B }
type ArchiveInput<R> = { companyId: string; actor: ReferenceActor; record: R }
type ListPage<B> = { items: B[]; nextCursor: string | null }
type Cursor = { value: CursorValue; id: string } | undefined

// Timestamps reach the client as ISO instants; `null` means the row is still offered.
const instantOf = (value: Date | null): string | null =>
  value === null ? null : value.toISOString()

const toDepartment = (row: DepartmentRow): DepartmentResponse => ({
  id: row.id,
  name: row.name,
  archivedAt: instantOf(row.archivedAt),
})

const toWorkLocation = (row: WorkLocationRow): WorkLocationResponse => ({
  id: row.id,
  name: row.name,
  country: row.country,
  state: row.state,
  archivedAt: instantOf(row.archivedAt),
})

const toGroup = (row: GroupRow): GroupResponse => ({
  id: row.id,
  name: row.name,
  archivedAt: instantOf(row.archivedAt),
})

const toCategory = (row: CategoryRow): CategoryResponse => ({
  id: row.id,
  key: row.key,
  name: row.name,
  cardinality: row.cardinality,
})

const toPolicy = (row: PolicyRow): PolicyResponse => ({
  id: row.id,
  categoryId: row.categoryId,
  name: row.name,
  config: row.config,
  archivedAt: instantOf(row.archivedAt),
})

const cursorOf = (raw: string | undefined): Cursor =>
  raw === undefined ? undefined : decodeCursor(raw, 'string')

// The reference lists a rule editor's id pickers have to load.
const LOOKUP_BY_FIELD: Readonly<Record<string, RuleFieldResponse['lookup']>> = {
  department_id: 'departments',
  work_location_id: 'work-locations',
  group: 'groups',
  manager_id: 'employees',
}

/** The field catalogue in its own order: what the rule builder offers, and nothing else. */
const ruleFields = (): RuleFieldList =>
  Object.entries(FIELD_CATALOGUE).map(([field, spec]) => {
    const lookup = LOOKUP_BY_FIELD[field]

    return {
      field,
      operators: [...spec.operators],
      valueType: spec.valueType,
      ...(spec.values === undefined ? {} : { values: [...spec.values] }),
      ...(lookup === undefined ? {} : { lookup }),
    }
  })

const pageOf = <R, B>(
  rows: readonly R[],
  limit: number,
  cursorValue: (row: R) => [CursorValue, string],
  toResponse: (row: R) => B,
): ListPage<B> => {
  const page = toPage(rows, limit, cursorValue)
  return { items: page.items.map(toResponse), nextCursor: page.nextCursor }
}

/** One create: the row, its audit event and no job (reference data is not an employee input). */
type CreatedSpec<R extends { id: string }, B extends Record<string, unknown>> = {
  companyId: string
  actor: ReferenceActor
  entityType: string
  insert: (tx: Executor, now: Date) => Promise<R>
  toResponse: (row: R) => B
}

/** One archive: the row comes in from the pipeline, so it is known to exist in the caller's company. */
type ArchivedSpec<
  R extends { id: string; archivedAt: Date | null },
  B extends Record<string, unknown>,
> = {
  companyId: string
  actor: ReferenceActor
  entityType: string
  record: R
  archive: (tx: Executor, now: Date) => Promise<R | undefined>
  reload: (tx: Executor) => Promise<R | undefined>
  toResponse: (row: R) => B
}

/**
 * The reference data HR sets up before rules can point at it. Every row is scoped to the caller's
 * company, every write records one event and queues no job, and only `archived_at` is ever updated
 * in place.
 */
export const createReferenceService = (deps: ReferenceServiceDeps) => {
  const created = async <R extends { id: string }, B extends Record<string, unknown>>(
    spec: CreatedSpec<R, B>,
  ): Promise<B> => {
    const now = deps.clock.now()

    return withDbErrors(() =>
      inTransaction(deps.db, async (tx) => {
        const row = await spec.insert(tx, now)
        const after = spec.toResponse(row)

        await deps.recordChange(tx, spec.companyId, {
          actor: spec.actor,
          entityType: spec.entityType,
          entityId: row.id,
          action: `${spec.entityType}.created`,
          before: null,
          after,
          jobs: [],
          now,
        })

        return after
      }),
    )
  }

  const archived = async <
    R extends { id: string; archivedAt: Date | null },
    B extends Record<string, unknown>,
  >(
    spec: ArchivedSpec<R, B>,
  ): Promise<B> => {
    const now = deps.clock.now()

    return withDbErrors(() =>
      inTransaction(deps.db, async (tx) => {
        const updated = await spec.archive(tx, now)

        // Already archived: the row is returned as it stands and nothing is written a second time.
        if (updated === undefined) {
          const current = await spec.reload(tx)
          if (current === undefined) throw notFound('not_found')
          return spec.toResponse(current)
        }

        const after = spec.toResponse(updated)
        await deps.recordChange(tx, spec.companyId, {
          actor: spec.actor,
          entityType: spec.entityType,
          entityId: updated.id,
          action: `${spec.entityType}.archived`,
          before: spec.toResponse(spec.record),
          after,
          jobs: [],
          now,
        })

        return after
      }),
    )
  }

  return {
    // Read by the archive routes' pipeline step, so a missing or foreign id is a 404.
    getDepartment: (companyId: string, id: string) =>
      deps.departmentQueries.getDepartmentById(deps.db, companyId, id),
    getWorkLocation: (companyId: string, id: string) =>
      deps.workLocationQueries.getWorkLocationById(deps.db, companyId, id),
    getGroup: (companyId: string, id: string) =>
      deps.groupQueries.getGroupById(deps.db, companyId, id),
    getPolicy: (companyId: string, id: string) =>
      deps.policyQueries.getPolicyById(deps.db, companyId, id),

    listDepartments: async (
      companyId: string,
      query: DepartmentListQuery,
    ): Promise<DepartmentPage> =>
      pageOf(
        await deps.departmentQueries.listDepartmentsPage(deps.db, companyId, {
          query: query.query,
          includeArchived: query.includeArchived ?? false,
          sortOrder: query.sortOrder,
          cursor: cursorOf(query.cursor),
          limit: query.limit + 1,
        }),
        query.limit,
        (row) => [row.name, row.id],
        toDepartment,
      ),

    listWorkLocations: async (
      companyId: string,
      query: WorkLocationListQuery,
    ): Promise<WorkLocationPage> =>
      pageOf(
        await deps.workLocationQueries.listWorkLocationsPage(deps.db, companyId, {
          query: query.query,
          includeArchived: query.includeArchived ?? false,
          country: query.country,
          sortOrder: query.sortOrder,
          cursor: cursorOf(query.cursor),
          limit: query.limit + 1,
        }),
        query.limit,
        (row) => [row.name, row.id],
        toWorkLocation,
      ),

    listGroups: async (companyId: string, query: GroupListQuery): Promise<GroupPage> =>
      pageOf(
        await deps.groupQueries.listGroupsPage(deps.db, companyId, {
          query: query.query,
          includeArchived: query.includeArchived ?? false,
          sortOrder: query.sortOrder,
          cursor: cursorOf(query.cursor),
          limit: query.limit + 1,
        }),
        query.limit,
        (row) => [row.name, row.id],
        toGroup,
      ),

    listCategories: async (companyId: string, query: CategoryListQuery): Promise<CategoryPage> =>
      pageOf(
        await deps.categoryQueries.listCategoriesPage(deps.db, companyId, {
          query: query.query,
          sortBy: query.sortBy,
          sortOrder: query.sortOrder,
          cursor: cursorOf(query.cursor),
          limit: query.limit + 1,
        }),
        query.limit,
        (row) => [query.sortBy === 'key' ? row.key : row.name, row.id],
        toCategory,
      ),

    listPolicies: async (companyId: string, query: PolicyListQuery): Promise<PolicyPage> =>
      pageOf(
        await deps.policyQueries.listPoliciesPage(deps.db, companyId, {
          query: query.query,
          includeArchived: query.includeArchived ?? false,
          categoryId: query.categoryId,
          sortOrder: query.sortOrder,
          cursor: cursorOf(query.cursor),
          limit: query.limit + 1,
        }),
        query.limit,
        (row) => [row.name, row.id],
        toPolicy,
      ),

    createDepartment: ({ companyId, actor, body }: CreateInput<CreateDepartment>) =>
      created({
        companyId,
        actor,
        entityType: 'department',
        insert: (tx, now) =>
          deps.departmentQueries.insertDepartment(tx, companyId, {
            id: uuidv7(),
            name: body.name,
            archivedAt: null,
            createdAt: now,
            updatedAt: now,
          }),
        toResponse: toDepartment,
      }),

    createWorkLocation: ({ companyId, actor, body }: CreateInput<CreateWorkLocation>) =>
      created({
        companyId,
        actor,
        entityType: 'work_location',
        insert: (tx, now) =>
          deps.workLocationQueries.insertWorkLocation(tx, companyId, {
            id: uuidv7(),
            name: body.name,
            country: body.country,
            state: body.state ?? null,
            archivedAt: null,
            createdAt: now,
            updatedAt: now,
          }),
        toResponse: toWorkLocation,
      }),

    createGroup: ({ companyId, actor, body }: CreateInput<CreateGroup>) =>
      created({
        companyId,
        actor,
        entityType: 'group',
        insert: (tx, now) =>
          deps.groupQueries.insertGroup(tx, companyId, {
            id: uuidv7(),
            name: body.name,
            archivedAt: null,
            createdAt: now,
            updatedAt: now,
          }),
        toResponse: toGroup,
      }),

    createCategory: ({ companyId, actor, body }: CreateInput<CreateCategory>) =>
      created({
        companyId,
        actor,
        entityType: 'category',
        insert: (tx, now) =>
          deps.categoryQueries.insertCategory(tx, companyId, {
            id: uuidv7(),
            key: body.key,
            name: body.name,
            cardinality: body.cardinality,
            createdAt: now,
            updatedAt: now,
          }),
        toResponse: toCategory,
      }),

    createPolicy: ({ companyId, actor, body }: CreateInput<CreatePolicy>) =>
      created({
        companyId,
        actor,
        entityType: 'policy',
        insert: (tx, now) =>
          deps.policyQueries.insertPolicy(tx, companyId, {
            id: uuidv7(),
            categoryId: body.categoryId,
            name: body.name,
            config: body.config ?? {},
            archivedAt: null,
            createdAt: now,
            updatedAt: now,
          }),
        toResponse: toPolicy,
      }),

    archiveDepartment: ({ companyId, actor, record }: ArchiveInput<DepartmentRow>) =>
      archived({
        companyId,
        actor,
        entityType: 'department',
        record,
        archive: (tx, now) =>
          deps.departmentQueries.archiveDepartment(tx, companyId, record.id, now),
        reload: (tx) => deps.departmentQueries.getDepartmentById(tx, companyId, record.id),
        toResponse: toDepartment,
      }),

    archiveWorkLocation: ({ companyId, actor, record }: ArchiveInput<WorkLocationRow>) =>
      archived({
        companyId,
        actor,
        entityType: 'work_location',
        record,
        archive: (tx, now) =>
          deps.workLocationQueries.archiveWorkLocation(tx, companyId, record.id, now),
        reload: (tx) => deps.workLocationQueries.getWorkLocationById(tx, companyId, record.id),
        toResponse: toWorkLocation,
      }),

    archiveGroup: ({ companyId, actor, record }: ArchiveInput<GroupRow>) =>
      archived({
        companyId,
        actor,
        entityType: 'group',
        record,
        archive: (tx, now) => deps.groupQueries.archiveGroup(tx, companyId, record.id, now),
        reload: (tx) => deps.groupQueries.getGroupById(tx, companyId, record.id),
        toResponse: toGroup,
      }),

    archivePolicy: ({ companyId, actor, record }: ArchiveInput<PolicyRow>) =>
      archived({
        companyId,
        actor,
        entityType: 'policy',
        record,
        archive: (tx, now) => deps.policyQueries.archivePolicy(tx, companyId, record.id, now),
        reload: (tx) => deps.policyQueries.getPolicyById(tx, companyId, record.id),
        toResponse: toPolicy,
      }),

    /** The rule builder's catalogue; pure, so it needs no company. */
    getRuleFields: (): RuleFieldList => ruleFields(),

    /**
     * A policy may only point at a category of the caller's company: the foreign key alone would
     * accept another company's category id.
     */
    assertKnownCategory: async (companyId: string, categoryId: string): Promise<void> => {
      const category = await deps.categoryQueries.getCategoryById(deps.db, companyId, categoryId)
      if (category === undefined) {
        throw unprocessable(
          'unknown_reference',
          'categoryId must name a category of your company',
          [{ path: 'body.categoryId', message: 'No such category in your company' }],
        )
      }
    },

    /**
     * Archiving a policy that a live rule version, pin or category default still uses would take it
     * out of the pickers while it still applies. An already archived policy is left to the archive
     * itself, which is a no-op.
     */
    assertPolicyNotInUse: async (companyId: string, policy: PolicyRow): Promise<void> => {
      if (policy.archivedAt !== null) return

      const inUse = await deps.policyQueries.isPolicyInUse(
        deps.db,
        companyId,
        policy.id,
        deps.clock.today(),
      )
      if (inUse) {
        throw conflict('policy_in_use', 'Used by a rule, a pin or a default that has not ended')
      }
    },
  }
}

export type ReferenceService = ReturnType<typeof createReferenceService>
