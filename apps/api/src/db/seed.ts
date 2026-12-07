import type { Clock } from '../lib/clock.js'
import type { Logger } from '../lib/logger.js'
import type { Db } from './client.js'

/**
 * Seeds reference data. Must be idempotent: it runs on every start (and against every fresh
 * test database), so re-running it must not duplicate rows or overwrite later edits.
 */
export const seed = async (deps: { db: Db; clock: Clock; logger: Logger }): Promise<void> => {
  deps.logger.info('seed: nothing to seed yet')
}
