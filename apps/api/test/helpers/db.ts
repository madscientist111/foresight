import { Client } from 'pg'
import { createDb, type DbHandle } from '../../src/db/client.js'
import { runMigrations } from '../../src/db/migrate.js'
import { uuidv7 } from '../../src/lib/uuid.js'

/** A fresh in-memory PGlite database per call, migrated and ready for a test file. */
const createPgliteTestDb = async (): Promise<DbHandle> => {
  const handle = await createDb({})
  await runMigrations(handle)
  return handle
}

const dropDatabase = async (baseUrl: string, name: string): Promise<void> => {
  const client = new Client({ connectionString: baseUrl })
  await client.connect()
  try {
    await client.query(`drop database if exists "${name}" with (force)`)
  } finally {
    await client.end()
  }
}

/**
 * When `TEST_DATABASE_URL` is set, builds a throwaway database on that real Postgres server and
 * drops it on close. Without it, each call is a fresh in-memory PGlite database.
 */
const createPostgresTestDb = async (baseUrl: string): Promise<DbHandle> => {
  const name = `foresight_test_${uuidv7().replaceAll('-', '')}`
  const admin = new Client({ connectionString: baseUrl })
  await admin.connect()
  try {
    await admin.query(`create database "${name}"`)
  } finally {
    await admin.end()
  }

  const url = new URL(baseUrl)
  url.pathname = `/${name}`

  try {
    const handle = await createDb({ databaseUrl: url.toString() })
    await runMigrations(handle)
    return {
      ...handle,
      close: async () => {
        await handle.close()
        await dropDatabase(baseUrl, name)
      },
    }
  } catch (err) {
    await dropDatabase(baseUrl, name)
    throw err
  }
}

/** A fresh migrated database on the real server in `TEST_DATABASE_URL`, or in-memory PGlite. */
export const createTestDb = async (): Promise<DbHandle> => {
  const baseUrl = process.env.TEST_DATABASE_URL
  return baseUrl ? createPostgresTestDb(baseUrl) : createPgliteTestDb()
}
