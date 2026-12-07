import { createHash } from 'node:crypto'
import { canonicalJson } from './canonical-json.js'

// One input row a preview read, in the form the preview signs: the table it came from, its id and
// the two instants that say which version it was.
export type FingerprintRow = {
  table: string
  id: string
  recordedAt: Date | string
  supersededAt: Date | string | null
}

// Previews hand this string back and the matching write recomputes it: a mismatch means the inputs
// moved between preview and save, which is a 409 `stale_preview`, never a silent overwrite.
export const fingerprint = (
  body: Record<string, unknown>,
  rows: readonly FingerprintRow[],
): string =>
  createHash('sha256')
    .update(`${canonicalJson(unsigned(body))}\n${fingerprintLines(rows).join('\n')}`, 'utf8')
    .digest('hex')

// The two keys the client echoes back are never signed: the write repeats the request without them
// and must reach the same hash as the preview did.
const unsigned = (body: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(body).filter(([key]) => key !== 'fingerprint' && key !== 'expectedVersion'),
  )

// Sorting the lines means the order the preview happened to read the rows in can never change the
// hash.
const fingerprintLines = (rows: readonly FingerprintRow[]): string[] => rows.map(lineOf).toSorted()

const lineOf = (row: FingerprintRow): string =>
  [
    row.table,
    row.id,
    instant(row.recordedAt),
    row.supersededAt === null ? '' : instant(row.supersededAt),
  ].join('|')

const instant = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : value
