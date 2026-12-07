import { changedFrom } from './changed-from.js'
import type { Dated } from './changed-from.js'
import type { IsoDate } from '../lib/dates.js'

export type DateRange = { validFrom: IsoDate; validTo: IsoDate | null }
export type SplicePiece<R> = {
  source: R
  part: 'head' | 'tail'
  validFrom: IsoDate
  validTo: IsoDate | null
}
export type SpliceResult<R> = { supersede: R[]; pieces: SplicePiece<R>[] }

// Half-open ranges `[validFrom, validTo)`, null = infinity, so a row ending where another starts
// does not overlap it.
export const overlaps = (a: DateRange, b: DateRange): boolean =>
  (a.validTo === null || b.validFrom < a.validTo) && (b.validTo === null || a.validFrom < b.validTo)

// Input rows are never updated or deleted: each one the new range overlaps is superseded, and the
// days outside the new range are kept as fresh head and tail rows that copy the old content.
export const spliceRange = <R extends DateRange & { id: string }>(
  current: readonly R[],
  range: DateRange,
): SpliceResult<R> => {
  const supersede: R[] = []
  const pieces: SplicePiece<R>[] = []

  for (const row of current) {
    if (!overlaps(row, range)) continue

    supersede.push(row)
    if (row.validFrom < range.validFrom) {
      pieces.push({ source: row, part: 'head', validFrom: row.validFrom, validTo: range.validFrom })
    }
    if (range.validTo !== null && (row.validTo === null || row.validTo > range.validTo)) {
      pieces.push({ source: row, part: 'tail', validFrom: range.validTo, validTo: row.validTo })
    }
  }

  return { supersede, pieces }
}

// The first day a row of the same table that starts after `date` is live for, so an insertion can
// see where the next range already begins.
export const nextStartAfter = (rows: readonly DateRange[], date: IsoDate): IsoDate | null =>
  rows.reduce<IsoDate | null>(
    (earliest, row) =>
      row.validFrom > date && (earliest === null || row.validFrom < earliest)
        ? row.validFrom
        : earliest,
    null,
  )

// What Recompute must start from after a splice: every superseded row is compared with the piece
// that keeps it alive (or with nothing when the new range swallowed it), and the inserted row is a
// change on its own start date. Pieces carry their source row's content, so a piece only differs
// from its source by its range; they are matched back to it by the `source` reference, which is the
// row object `spliceRange` was given.
export const splicedChangedFrom = <R extends DateRange>(
  result: SpliceResult<R>,
  inserted: Dated | null,
  contentOf: (row: R) => unknown,
): IsoDate | null => {
  const pairs = result.supersede.flatMap<readonly [Dated | null, Dated | null]>((row) => {
    const content = contentOf(row)
    const own: Dated = { validFrom: row.validFrom, validTo: row.validTo, content }
    const kept = result.pieces.filter((piece) => piece.source === row)
    const head = kept.find((piece) => piece.part === 'head')
    const tail = kept.find((piece) => piece.part === 'tail')

    if (head === undefined) return [[own, tail === undefined ? null : asDated(tail, content)]]

    // A row cut at both ends leaves a head and a tail: the head starts the change, the tail is a
    // second later change back to the row's own content.
    if (tail === undefined) return [[own, asDated(head, content)]]

    return [
      [own, asDated(head, content)],
      [asDated(tail, content), null],
    ]
  })

  const dates = [...pairs, [inserted, null] as const]
    .map(([old, next]) => changedFrom(old, next))
    .filter((date): date is IsoDate => date !== null)

  return dates.reduce<IsoDate | null>(
    (earliest, date) => (earliest === null || date < earliest ? date : earliest),
    null,
  )
}

const asDated = (range: DateRange, content: unknown): Dated => ({
  validFrom: range.validFrom,
  validTo: range.validTo,
  content,
})
