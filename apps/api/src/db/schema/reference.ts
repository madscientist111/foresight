import { sql } from 'drizzle-orm'
import {
  char,
  check,
  date,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { organization, user } from './auth.js'
import { timestamps } from './columns.js'
import { cardinalityEnum } from './enums.js'

export const departments = pgTable(
  'departments',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    name: text('name').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('departments_live_name_uq')
      .on(t.companyId, t.name)
      .where(sql`${t.archivedAt} is null`),
  ],
)

export const workLocations = pgTable(
  'work_locations',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    name: text('name').notNull(),
    country: char('country', { length: 2 }).notNull(),
    state: text('state'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('work_locations_live_name_uq')
      .on(t.companyId, t.name)
      .where(sql`${t.archivedAt} is null`),
  ],
)

export const groups = pgTable(
  'groups',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    name: text('name').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('groups_live_name_uq')
      .on(t.companyId, t.name)
      .where(sql`${t.archivedAt} is null`),
  ],
)

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    key: text('key').notNull(),
    name: text('name').notNull(),
    cardinality: cardinalityEnum('cardinality').notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex('categories_company_key_uq').on(t.companyId, t.key)],
)

export const policies = pgTable(
  'policies',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    name: text('name').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('policies_live_name_uq')
      .on(t.companyId, t.categoryId, t.name)
      .where(sql`${t.archivedAt} is null`),
  ],
)

// EXCLUDE category_defaults_no_overlap (company_id =, category_id =, daterange &&)
// WHERE superseded_at IS NULL: added by a raw SQL migration.
export const categoryDefaults = pgTable(
  'category_defaults',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => policies.id),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    createdBy: text('created_by').references(() => user.id),
    ...timestamps(),
  },
  (t) => [
    check(
      'category_defaults_valid_range_ck',
      sql`${t.validTo} is null or ${t.validTo} > ${t.validFrom}`,
    ),
  ],
)

export type Department = typeof departments.$inferSelect
export type NewDepartment = typeof departments.$inferInsert
export type WorkLocation = typeof workLocations.$inferSelect
export type NewWorkLocation = typeof workLocations.$inferInsert
export type Group = typeof groups.$inferSelect
export type NewGroup = typeof groups.$inferInsert
export type Category = typeof categories.$inferSelect
export type NewCategory = typeof categories.$inferInsert
export type Policy = typeof policies.$inferSelect
export type NewPolicy = typeof policies.$inferInsert
export type CategoryDefault = typeof categoryDefaults.$inferSelect
export type NewCategoryDefault = typeof categoryDefaults.$inferInsert
