import type { ResolveSession } from '../api/context.js'
import type { Db } from '../db/client.js'
import { insertEvent } from '../db/queries/events.queries.js'
import { enqueueJob } from '../db/queries/recompute_jobs.queries.js'
import { createDerive, deriveQueries, type Derive } from '../derive/load.js'
import type { Clock } from '../lib/clock.js'
import { createRecordChange, type RecordChange } from './record-change.js'

/** What every Define route factory receives from `createApp`; each builds its own service from it. */
export type DefineRouteDeps = { resolveSession: ResolveSession; db: Db; clock: Clock }

export type DefineBase = { db: Db; clock: Clock; derive: Derive; recordChange: RecordChange }

/** The pieces every Define service shares: the database, the clock, the derive loaders and recordChange. */
export const defineBase = (deps: DefineRouteDeps): DefineBase => ({
  db: deps.db,
  clock: deps.clock,
  derive: createDerive({ queries: deriveQueries }),
  recordChange: createRecordChange({ insertEvent, enqueueJob }),
})
