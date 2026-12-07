import { describe, expect, it } from 'vitest'
import {
  nextStartAfter,
  overlaps,
  spliceRange,
  splicedChangedFrom,
} from '../../src/define/splice.js'
import type { DateRange, SplicePiece } from '../../src/define/splice.js'
import type { Dated } from '../../src/define/changed-from.js'
import type { IsoDate } from '../../src/lib/dates.js'

type Row = DateRange & { id: string; content: string }

const row = (id: string, validFrom: IsoDate, validTo: IsoDate | null, content = id): Row => ({
  id,
  validFrom,
  validTo,
  content,
})

const contentOf = (source: Row): unknown => source.content

const inserted = (validFrom: IsoDate, validTo: IsoDate | null, content: unknown): Dated => ({
  validFrom,
  validTo,
  content,
})

const pieceOutline = (pieces: readonly SplicePiece<Row>[]) =>
  pieces.map(({ source, part, validFrom, validTo }) => [source.id, part, validFrom, validTo])

const A = row('A', '2023-03-01', null)
const shortA = row('A', '2023-03-01', '2024-06-01')
const B = row('B', '2024-06-01', null)

describe('overlaps', () => {
  const touching: DateRange = { validFrom: '2024-06-01', validTo: null }
  const cases: Array<[string, DateRange, DateRange, boolean]> = [
    [
      'identical',
      { validFrom: '2024-01-01', validTo: '2025-01-01' },
      { validFrom: '2024-01-01', validTo: '2025-01-01' },
      true,
    ],
    [
      'contained',
      { validFrom: '2024-01-01', validTo: '2025-01-01' },
      { validFrom: '2024-03-01', validTo: '2024-04-01' },
      true,
    ],
    [
      'touching at the left edge (half-open)',
      { validFrom: '2020-01-01', validTo: '2024-06-01' },
      touching,
      false,
    ],
    [
      'touching at the right edge (half-open)',
      { validFrom: '2024-06-01', validTo: '2025-01-01' },
      { validFrom: '2023-01-01', validTo: '2024-06-01' },
      false,
    ],
    [
      'open-ended both sides',
      { validFrom: '2024-01-01', validTo: null },
      { validFrom: '2025-01-01', validTo: null },
      true,
    ],
    [
      'open-ended against a bounded row',
      { validFrom: '2024-01-01', validTo: null },
      { validFrom: '2023-01-01', validTo: '2024-01-01' },
      false,
    ],
    [
      'disjoint',
      { validFrom: '2020-01-01', validTo: '2021-01-01' },
      { validFrom: '2024-01-01', validTo: '2025-01-01' },
      false,
    ],
  ]

  it.each(cases)('%s', (_name, a, b, expected) => {
    expect(overlaps(a, b)).toBe(expected)
    expect(overlaps(b, a)).toBe(expected)
  })
})

describe('spliceRange', () => {
  const cases: Array<{
    name: string
    current: Row[]
    range: DateRange
    supersede: string[]
    pieces: Array<[string, 'head' | 'tail', IsoDate, IsoDate | null]>
  }> = [
    {
      name: 'new open-ended range over an open-ended row',
      current: [A],
      range: { validFrom: '2026-07-01', validTo: null },
      supersede: ['A'],
      pieces: [['A', 'head', '2023-03-01', '2026-07-01']],
    },
    {
      name: 'range across two rows',
      current: [shortA, B],
      range: { validFrom: '2024-01-01', validTo: '2025-01-01' },
      supersede: ['A', 'B'],
      pieces: [
        ['A', 'head', '2023-03-01', '2024-01-01'],
        ['B', 'tail', '2025-01-01', null],
      ],
    },
    {
      name: 'range inside one row',
      current: [row('A', '2020-01-01', null)],
      range: { validFrom: '2024-01-01', validTo: '2025-01-01' },
      supersede: ['A'],
      pieces: [
        ['A', 'head', '2020-01-01', '2024-01-01'],
        ['A', 'tail', '2025-01-01', null],
      ],
    },
    {
      name: 'range covers the row exactly',
      current: [row('A', '2024-01-01', '2025-01-01')],
      range: { validFrom: '2024-01-01', validTo: '2025-01-01' },
      supersede: ['A'],
      pieces: [],
    },
    {
      name: 'no overlap because the range starts where the row ends',
      current: [row('A', '2020-01-01', '2024-01-01')],
      range: { validFrom: '2024-01-01', validTo: null },
      supersede: [],
      pieces: [],
    },
    {
      name: 'empty current',
      current: [],
      range: { validFrom: '2024-01-01', validTo: null },
      supersede: [],
      pieces: [],
    },
    {
      name: 'range starts before the row',
      current: [row('A', '2024-06-01', null)],
      range: { validFrom: '2024-01-01', validTo: '2024-09-01' },
      supersede: ['A'],
      pieces: [['A', 'tail', '2024-09-01', null]],
    },
  ]

  it.each(cases)('$name', ({ current, range, supersede, pieces }) => {
    const result = spliceRange(current, range)

    expect(result.supersede.map((source) => source.id)).toEqual(supersede)
    expect(pieceOutline(result.pieces)).toEqual(pieces)
  })

  it('keeps the source row object on each piece so its content can be copied', () => {
    const current = [row('A', '2020-01-01', null, 'policy-1')]
    const result = spliceRange(current, { validFrom: '2024-01-01', validTo: '2025-01-01' })

    expect(result.pieces.every((piece) => piece.source.content === 'policy-1')).toBe(true)
  })

  it('leaves rows outside the range untouched', () => {
    const outside = row('C', '2019-01-01', '2020-01-01')
    const result = spliceRange([outside, A], { validFrom: '2026-07-01', validTo: null })

    expect(result.supersede).toEqual([A])
    expect(result.pieces.some((piece) => piece.source === outside)).toBe(false)
  })
})

describe('nextStartAfter', () => {
  const rows: DateRange[] = [
    { validFrom: '2023-03-01', validTo: '2024-01-01' },
    { validFrom: '2024-06-01', validTo: null },
  ]
  const cases: Array<[string, readonly DateRange[], IsoDate, IsoDate | null]> = [
    ['the next start', rows, '2023-05-01', '2024-06-01'],
    ['strictly greater, so a start on the date itself is skipped', rows, '2024-06-01', null],
    ['the first start', rows, '2023-02-01', '2023-03-01'],
    ['a start exactly on the date', rows, '2023-03-01', '2024-06-01'],
    ['no rows', [], '2024-01-01', null],
    ['after every start', rows, '2025-01-01', null],
  ]

  it.each(cases)('%s', (_name, dates, date, expected) => {
    expect(nextStartAfter(dates, date)).toBe(expected)
  })
})

describe('splicedChangedFrom', () => {
  it('starts at the new range when it cuts an open-ended row', () => {
    const result = spliceRange([A], { validFrom: '2026-07-01', validTo: null })

    expect(splicedChangedFrom(result, inserted('2026-07-01', null, 'Y'), contentOf)).toBe(
      '2026-07-01',
    )
  })

  it('starts at the new range when it sits inside a row', () => {
    const result = spliceRange([row('A', '2020-01-01', null)], {
      validFrom: '2024-01-01',
      validTo: '2025-01-01',
    })

    expect(splicedChangedFrom(result, inserted('2024-01-01', '2025-01-01', 'Y'), contentOf)).toBe(
      '2024-01-01',
    )
  })

  it('takes the earliest of several changed rows', () => {
    const result = spliceRange([shortA, B], {
      validFrom: '2024-01-01',
      validTo: '2025-01-01',
    })

    expect(splicedChangedFrom(result, inserted('2024-01-01', '2025-01-01', 'Y'), contentOf)).toBe(
      '2024-01-01',
    )
  })

  it('is null when nothing was superseded and nothing was inserted', () => {
    expect(splicedChangedFrom({ supersede: [], pieces: [] }, null, contentOf)).toBeNull()
  })

  it('starts at the inserted row when nothing was superseded', () => {
    expect(
      splicedChangedFrom(
        { supersede: [], pieces: [] },
        inserted('2026-07-01', null, 'Y'),
        contentOf,
      ),
    ).toBe('2026-07-01')
  })

  it('finds the offboarding date from the cut head piece', () => {
    const a = row('A', '2022-04-01', null)
    const result = {
      supersede: [a],
      pieces: [
        { source: a, part: 'head' as const, validFrom: '2022-04-01', validTo: '2026-10-01' },
      ],
    }

    expect(splicedChangedFrom(result, null, contentOf)).toBe('2026-10-01')
  })

  it('returns null when the pieces leave every row exactly as it was', () => {
    const a = row('A', '2022-04-01', null)
    const unchanged = {
      supersede: [a],
      pieces: [{ source: a, part: 'head' as const, validFrom: '2022-04-01', validTo: null }],
    }

    expect(splicedChangedFrom(unchanged, null, contentOf)).toBeNull()
  })
})
