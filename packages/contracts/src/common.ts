import { z } from 'zod'

// Shared primitives. Dates are calendar days in the company timezone, instants are ISO
// timestamps, ids are UUIDv7 strings made by the app.

// Our date maths (Date.UTC) reads years 0100-9999 only, and Postgres refuses year 0000, so an
// earlier year is a validation error here rather than a failure deep in a service.
const MIN_DATE_YEAR = 100

export const IsoDateSchema = z.iso
  .date()
  .refine((value) => Number(value.slice(0, 4)) >= MIN_DATE_YEAR, {
    message: 'Invalid ISO date: year must be between 0100 and 9999',
  })

export const InstantSchema = z.iso.datetime({ offset: true })

export const IdSchema = z.uuid()

export const IdParamsSchema = z.strictObject({ id: IdSchema })

// sha256 of the canonical request body plus the rows the preview read, as lowercase hex.
export const FingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/)

// Postgres text and jsonb refuse a NUL byte, so every string we store is checked for one here.
export const hasNoNulByte = (value: string): boolean => !value.includes('\u0000')

export const NUL_BYTE_MESSAGE = 'Must not contain a NUL byte'

/** Free text we store: trimmed, not empty, at most `max` characters, no NUL byte. */
export const textSchema = (max: number) =>
  z.string().trim().min(1).max(max).refine(hasNoNulByte, { message: NUL_BYTE_MESSAGE })

export const NameSchema = textSchema(200)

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
