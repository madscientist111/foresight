import type { Executor } from './types.js'

/** Runs fn in one transaction on either driver; deferred constraints are checked at its commit. */
export const inTransaction = <T>(db: Executor, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  db.transaction((tx) => fn(tx))
