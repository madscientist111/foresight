import { drizzle } from 'drizzle-orm/node-postgres'
import { createAuth } from './auth.js'

/**
 * Only for the better-auth CLI (`auth generate`), which needs a static `auth` export to read the
 * schema from. The database handle is a mock: the CLI never connects.
 */
export const auth = createAuth({
  db: drizzle.mock(),
  secret: 'cli-only-not-a-secret-cli-only-not-a-secret',
  baseURL: 'http://localhost:8787',
})
