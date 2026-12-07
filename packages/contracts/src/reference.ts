import { z } from 'zod'
import { BooleanQuerySchema, IdSchema, NameSchema } from './common.js'
import { listQuerySchema, pageSchema } from './list.js'

// The reference data HR sets up before rules can point at it: departments, work locations,
// groups, policy categories and the policies inside them.

// ISO 3166-1 alpha-2, uppercase.
const CountrySchema = z.string().regex(/^[A-Z]{2}$/)

const StateSchema = z.string().trim().min(1).max(100)

const CategoryKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)

// Responses: ids are strings so a stored row parses even if an id predates uuid validation, and
// timestamps are ISO strings; `archivedAt` null means the row is still offered for new choices.

export const DepartmentSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  archivedAt: z.string().nullable(),
})

export const WorkLocationSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  country: CountrySchema,
  state: z.string().nullable(),
  archivedAt: z.string().nullable(),
})

export const GroupSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  archivedAt: z.string().nullable(),
})

export const CategorySchema = z.strictObject({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  cardinality: z.enum(['one', 'many']),
})

export const PolicySchema = z.strictObject({
  id: z.string(),
  categoryId: z.string(),
  name: z.string(),
  config: z.record(z.string(), z.unknown()),
  archivedAt: z.string().nullable(),
})

// The rule builder offers exactly these fields and operators; `values` lists the allowed options
// for an enum, `lookup` names the reference list a picker has to load.
export const RuleFieldSchema = z.strictObject({
  field: z.string(),
  operators: z.array(z.string()),
  valueType: z.enum(['enum', 'string', 'id', 'number', 'boolean', 'date']),
  values: z.array(z.string()).optional(),
  lookup: z.enum(['departments', 'work-locations', 'groups', 'employees']).optional(),
})

export const RuleFieldListSchema = z.array(RuleFieldSchema)

// Create bodies. The company comes from the session, never from the body.

export const CreateDepartmentSchema = z.strictObject({ name: NameSchema })

export const CreateGroupSchema = z.strictObject({ name: NameSchema })

export const CreateWorkLocationSchema = z.strictObject({
  name: NameSchema,
  country: CountrySchema,
  state: StateSchema.nullable().optional(),
})

export const CreateCategorySchema = z.strictObject({
  key: CategoryKeySchema,
  name: NameSchema,
  cardinality: z.enum(['one', 'many']),
})

export const CreatePolicySchema = z.strictObject({
  categoryId: IdSchema,
  name: NameSchema,
  config: z.record(z.string(), z.unknown()).optional(),
})

// List queries and pages. Archived rows are hidden unless `includeArchived=true`.

const archivedFilter = { includeArchived: BooleanQuerySchema.optional() }

export const DepartmentListQuerySchema = listQuerySchema({
  sortBy: ['name'],
  defaultSortBy: 'name',
  filters: archivedFilter,
})

export const WorkLocationListQuerySchema = listQuerySchema({
  sortBy: ['name'],
  defaultSortBy: 'name',
  filters: { ...archivedFilter, country: CountrySchema.optional() },
})

export const GroupListQuerySchema = listQuerySchema({
  sortBy: ['name'],
  defaultSortBy: 'name',
  filters: archivedFilter,
})

export const CategoryListQuerySchema = listQuerySchema({
  sortBy: ['key', 'name'],
  defaultSortBy: 'key',
  filters: {},
})

export const PolicyListQuerySchema = listQuerySchema({
  sortBy: ['name'],
  defaultSortBy: 'name',
  filters: { ...archivedFilter, categoryId: IdSchema.optional() },
})

export const DepartmentPageSchema = pageSchema(DepartmentSchema)
export const WorkLocationPageSchema = pageSchema(WorkLocationSchema)
export const GroupPageSchema = pageSchema(GroupSchema)
export const CategoryPageSchema = pageSchema(CategorySchema)
export const PolicyPageSchema = pageSchema(PolicySchema)

export type Department = z.infer<typeof DepartmentSchema>
export type WorkLocation = z.infer<typeof WorkLocationSchema>
export type Group = z.infer<typeof GroupSchema>
export type Category = z.infer<typeof CategorySchema>
export type Policy = z.infer<typeof PolicySchema>
export type RuleField = z.infer<typeof RuleFieldSchema>
export type RuleFieldList = z.infer<typeof RuleFieldListSchema>
export type CreateDepartment = z.infer<typeof CreateDepartmentSchema>
export type CreateGroup = z.infer<typeof CreateGroupSchema>
export type CreateWorkLocation = z.infer<typeof CreateWorkLocationSchema>
export type CreateCategory = z.infer<typeof CreateCategorySchema>
export type CreatePolicy = z.infer<typeof CreatePolicySchema>
export type DepartmentListQuery = z.infer<typeof DepartmentListQuerySchema>
export type WorkLocationListQuery = z.infer<typeof WorkLocationListQuerySchema>
export type GroupListQuery = z.infer<typeof GroupListQuerySchema>
export type CategoryListQuery = z.infer<typeof CategoryListQuerySchema>
export type PolicyListQuery = z.infer<typeof PolicyListQuerySchema>
export type DepartmentPage = z.infer<typeof DepartmentPageSchema>
export type WorkLocationPage = z.infer<typeof WorkLocationPageSchema>
export type GroupPage = z.infer<typeof GroupPageSchema>
export type CategoryPage = z.infer<typeof CategoryPageSchema>
export type PolicyPage = z.infer<typeof PolicyPageSchema>
