import { z } from 'zod'

// Shared primitives. Dates are calendar days in the company timezone, instants are ISO
// timestamps, ids are UUIDv7 strings made by the app.

export const IsoDateSchema = z.iso.date()

export const InstantSchema = z.iso.datetime({ offset: true })

export const IdSchema = z.uuid()

export const IdParamsSchema = z.strictObject({ id: IdSchema })

// sha256 of the canonical request body plus the rows the preview read, as lowercase hex.
export const FingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/)

export const NameSchema = z.string().trim().min(1).max(200)

export const JobIdSchema = IdSchema

// Query strings arrive as text: 'true' becomes true, anything else is refused by the enum.
export const BooleanQuerySchema = z.enum(['true', 'false']).transform((value) => value === 'true')

export type IsoDate = z.infer<typeof IsoDateSchema>
export type Instant = z.infer<typeof InstantSchema>
export type Id = z.infer<typeof IdSchema>
export type IdParams = z.infer<typeof IdParamsSchema>
export type Fingerprint = z.infer<typeof FingerprintSchema>
export type Name = z.infer<typeof NameSchema>
export type JobId = z.infer<typeof JobIdSchema>
export type BooleanQuery = z.infer<typeof BooleanQuerySchema>
