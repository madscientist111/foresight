import { z } from 'zod'
import { isCalendarDate } from '../lib/clock.js'
import type { IsoDate } from '../lib/dates.js'

export type JobScope =
  | { type: 'employees'; ids: string[]; from: IsoDate }
  | { type: 'rule'; ruleId: string; from: IsoDate }
  | { type: 'cat'; categoryId: string; from: IsoDate }

// A business date is a calendar day (2026-02-30 is not one), not just a string that looks like one.
const isoDate = z.string().refine(isCalendarDate, 'must be a calendar day (YYYY-MM-DD)')

// Strict objects: an unexpected key means the producer and this worker disagree about the scope,
// and recomputing less than the job asked for would hide that.
const scopeSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('employees'), ids: z.array(z.uuid()), from: isoDate }),
  z.strictObject({ type: z.literal('rule'), ruleId: z.uuid(), from: isoDate }),
  z.strictObject({ type: z.literal('cat'), categoryId: z.uuid(), from: isoDate }),
])

/** Parses a `recompute_jobs.scope`; an unreadable scope throws, and the job's error carries why. */
export const parseJobScope = (value: unknown): JobScope => scopeSchema.parse(value)
