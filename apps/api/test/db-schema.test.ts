import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { DbHandle } from '../src/db/client.js'
import { createTestDb } from './helpers/db.js'

/** PGlite returns `{ rows }`, node-postgres a result object; accept both. */
const rowsOf = <T = Record<string, unknown>>(result: unknown): T[] => {
  if (Array.isArray(result)) return result as T[]
  if (result !== null && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows?: T[] }).rows
    return rows ?? []
  }
  return []
}

const EXPECTED_TABLES = [
  'assignment_changes',
  'categories',
  'category_defaults',
  'departments',
  'employee_versions',
  'employees',
  'events',
  'group_memberships',
  'groups',
  'nightly_runs',
  'overrides',
  'policies',
  'policy_assignments',
  'recompute_jobs',
  'rule_condition_groups',
  'rule_conditions',
  'rule_version_policies',
  'rule_versions',
  'rules',
  'work_locations',
] as const

const EXPECTED_EXCLUSIONS = [
  { name: 'category_defaults_no_overlap', table: 'category_defaults' },
  { name: 'employee_versions_no_overlap', table: 'employee_versions' },
  { name: 'group_memberships_no_overlap', table: 'group_memberships' },
  { name: 'rule_versions_no_overlap', table: 'rule_versions' },
  { name: 'overrides_no_overlap_per_policy', table: 'overrides' },
  { name: 'overrides_one_pin_per_category', table: 'overrides' },
  { name: 'policy_assignments_one_per_category', table: 'policy_assignments' },
  { name: 'policy_assignments_no_overlap_per_policy', table: 'policy_assignments' },
] as const

const EXPECTED_CHECKS = [
  'category_defaults_valid_range_ck',
  'employee_versions_valid_range_ck',
  'group_memberships_valid_range_ck',
  'overrides_block_not_single_ck',
  'overrides_valid_range_ck',
  'policy_assignments_valid_range_ck',
  'rule_versions_valid_range_ck',
] as const

const EXPECTED_INDEXES = [
  'categories_company_key_uq',
  'departments_live_name_uq',
  'employees_company_email_uq',
  'employees_company_user_uq',
  'groups_live_name_uq',
  'policies_live_name_uq',
  'recompute_jobs_queued_scope_uq',
  'rule_versions_rule_version_uq',
  'work_locations_live_name_uq',
] as const

describe('migrations and catalogue', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('creates exactly the expected tables in the public schema', async () => {
    const rows = rowsOf<{ table_name: string }>(
      await handle.db.execute(sql`
        select table_name
        from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'
      `),
    )

    expect(rows.map((row) => row.table_name).toSorted()).toEqual([...EXPECTED_TABLES])
  })

  it('gives every table not-null created_at and updated_at columns with a default', async () => {
    const rows = rowsOf<{
      table_name: string
      column_name: string
      is_nullable: string
      column_default: string | null
    }>(
      await handle.db.execute(sql`
        select table_name, column_name, is_nullable, column_default
        from information_schema.columns
        where table_schema = 'public' and column_name in ('created_at', 'updated_at')
      `),
    )

    for (const table of EXPECTED_TABLES) {
      for (const column of ['created_at', 'updated_at']) {
        const row = rows.find(
          (candidate) => candidate.table_name === table && candidate.column_name === column,
        )
        expect(row, `${table}.${column} must exist`).toBeDefined()
        expect(row?.is_nullable, `${table}.${column} must be not null`).toBe('NO')
        expect(row?.column_default, `${table}.${column} must have a default`).not.toBeNull()
      }
    }
  })

  it('installs btree_gist', async () => {
    const rows = rowsOf(
      await handle.db.execute(sql`select 1 from pg_extension where extname = 'btree_gist'`),
    )
    expect(rows).toHaveLength(1)
  })

  it('installs every exclusion constraint as deferrable and initially deferred', async () => {
    const rows = rowsOf<{
      conname: string
      table_name: string
      condeferrable: boolean
      condeferred: boolean
    }>(
      await handle.db.execute(sql`
        select conname, conrelid::regclass::text as table_name, condeferrable, condeferred
        from pg_constraint
        where contype = 'x'
      `),
    )

    for (const expected of EXPECTED_EXCLUSIONS) {
      const row = rows.find((candidate) => candidate.conname === expected.name)
      expect(row, `${expected.name} must exist`).toBeDefined()
      expect(row?.table_name, `${expected.name} table`).toBe(expected.table)
      expect(row?.condeferrable, `${expected.name} must be deferrable`).toBe(true)
      expect(row?.condeferred, `${expected.name} must be initially deferred`).toBe(true)
    }
  })

  it('installs every check constraint', async () => {
    const rows = rowsOf<{ conname: string; table_name: string }>(
      await handle.db.execute(sql`
        select conname, conrelid::regclass::text as table_name
        from pg_constraint
        where contype = 'c'
      `),
    )
    const names = rows.map((row) => row.conname)

    expect(names).toEqual(expect.arrayContaining([...EXPECTED_CHECKS]))
  })

  it('installs every partial and unique index', async () => {
    const rows = rowsOf<{ indexname: string }>(
      await handle.db.execute(sql`
        select indexname from pg_indexes where schemaname = 'public'
      `),
    )
    const names = rows.map((row) => row.indexname)

    expect(names).toEqual(expect.arrayContaining([...EXPECTED_INDEXES]))
  })
})
