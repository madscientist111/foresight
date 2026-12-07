import { timestamp } from 'drizzle-orm/pg-core'

/** Fresh `created_at` / `updated_at` builders; spread into every table. */
export const timestamps = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})
