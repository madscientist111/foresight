import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { DbHandle } from '../src/db/client.js'
import { assertBtreeGist, runMigrations } from '../src/db/migrate.js'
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

describe('test database', () => {
  let handle: DbHandle

  const migrationCount = async (): Promise<number> => {
    const rows = rowsOf<{ count: number }>(
      await handle.db.execute(sql`select count(*)::int as count from drizzle.__drizzle_migrations`),
    )
    return rows[0]?.count ?? -1
  }

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('creates a migrated in-memory PGlite database with btree_gist', async () => {
    expect(handle.kind).toBe('pglite')
    const rows = rowsOf(
      await handle.db.execute(sql`select 1 as ok from pg_extension where extname = 'btree_gist'`),
    )
    expect(rows).toHaveLength(1)
  })

  it('assertBtreeGist resolves on the migrated database', async () => {
    await expect(assertBtreeGist(handle.db)).resolves.toBeUndefined()
  })

  it('supports exclusion constraints over half-open date ranges', async () => {
    await handle.db.execute(
      sql`create temp table t (id int, emp text, during daterange, exclude using gist (emp with =, during with &&))`,
    )
    await handle.db.execute(
      sql`insert into t (id, emp, during) values (1, 'e1', '[2026-01-01,2026-06-01)')`,
    )
    await expect(
      handle.db.execute(
        sql`insert into t (id, emp, during) values (2, 'e1', '[2026-03-01,2026-09-01)')`,
      ),
    ).rejects.toMatchObject({ cause: { code: '23P01' } }) // exclusion_violation
    await handle.db.execute(
      sql`insert into t (id, emp, during) values (3, 'e2', '[2026-03-01,2026-09-01)')`,
    )
    await handle.db.execute(
      sql`insert into t (id, emp, during) values (4, 'e1', '[2026-06-01,2026-09-01)')`,
    )

    const rows = rowsOf<{ count: number }>(
      await handle.db.execute(sql`select count(*)::int as count from t`),
    )
    expect(rows[0]?.count).toBe(3)
  })

  it('runs migrations a second time without changing anything', async () => {
    const before = await migrationCount()
    await expect(runMigrations(handle)).resolves.toBeUndefined()
    expect(await migrationCount()).toBe(before)

    const extension = rowsOf(
      await handle.db.execute(sql`select 1 as ok from pg_extension where extname = 'btree_gist'`),
    )
    expect(extension).toHaveLength(1)
  })
})
