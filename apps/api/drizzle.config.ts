import { defineConfig } from 'drizzle-kit'

/**
 * Migrations only through tooling: `drizzle-kit generate` for tables and
 * `drizzle-kit generate --custom` for extensions, exclusion constraints and partial indexes.
 * Never `drizzle-kit push`.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  ...(process.env.DATABASE_URL ? { dbCredentials: { url: process.env.DATABASE_URL } } : {}),
})
