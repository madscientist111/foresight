/** Every UPDATE goes through this so updated_at is always set (AGENTS.md convention 7). */
export const touch = <T extends object>(values: T, now: Date): T & { updatedAt: Date } => ({
  ...values,
  updatedAt: now,
})
