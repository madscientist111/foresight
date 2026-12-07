import { z } from 'zod'
import { IsoDateSchema, JobIdSchema } from './common.js'

// POST /api/admin/nightly: run the date-driven catch-up up to a date. `wait` is left to the
// server when absent, which waits on the single-connection PGlite demo and not on Postgres.

export const RunNightlySchema = z.strictObject({
  date: IsoDateSchema,
  wait: z.boolean().optional(),
})

export const NightlyRunResultSchema = z.object({
  runDates: z.array(IsoDateSchema),
  jobIds: z.array(JobIdSchema),
  today: IsoDateSchema,
})

export type RunNightly = z.infer<typeof RunNightlySchema>
export type NightlyRunResult = z.infer<typeof NightlyRunResultSchema>
