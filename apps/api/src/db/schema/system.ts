import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { organization, user } from './auth.js'
import { timestamps } from './columns.js'
import { actorTypeEnum, jobStatusEnum } from './enums.js'

export const recomputeJobs = pgTable(
  'recompute_jobs',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    scope: jsonb('scope').$type<Record<string, unknown>>().notNull(),
    scopeKey: text('scope_key'),
    batchOf: uuid('batch_of').references((): AnyPgColumn => recomputeJobs.id),
    causeEventId: uuid('cause_event_id').references((): AnyPgColumn => events.id),
    status: jobStatusEnum('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedBy: text('locked_by'),
    error: text('error'),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    index('recompute_jobs_claim_idx').on(t.status, t.runAfter, t.id),
    index('recompute_jobs_batch_of_idx').on(t.companyId, t.batchOf),
    uniqueIndex('recompute_jobs_queued_scope_uq')
      .on(t.companyId, t.scopeKey)
      .where(sql`${t.status} = 'queued'`),
  ],
)

export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    actorType: actorTypeEnum('actor_type').notNull(),
    actorId: text('actor_id').references(() => user.id),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    action: text('action').notNull(),
    before: jsonb('before').$type<Record<string, unknown> | null>(),
    after: jsonb('after').$type<Record<string, unknown> | null>(),
    ...timestamps(),
  },
  (t) => [
    index('events_entity_idx').on(t.companyId, t.entityType, t.entityId),
    index('events_created_idx').on(t.companyId, t.createdAt),
  ],
)

export const nightlyRuns = pgTable(
  'nightly_runs',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    runDate: date('run_date', { mode: 'string' }).notNull(),
    status: text('status').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.runDate], name: 'nightly_runs_pkey' })],
)

export type RecomputeJob = typeof recomputeJobs.$inferSelect
export type NewRecomputeJob = typeof recomputeJobs.$inferInsert
export type Event = typeof events.$inferSelect
export type NewEvent = typeof events.$inferInsert
export type NightlyRun = typeof nightlyRuns.$inferSelect
export type NewNightlyRun = typeof nightlyRuns.$inferInsert
