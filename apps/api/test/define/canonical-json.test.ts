import { describe, expect, it } from 'vitest'
import { canonicalJson } from '../../src/define/canonical-json.js'

describe('canonicalJson', () => {
  it('sorts object keys recursively', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 2 }] } })).toBe(
      '{"a":{"c":[3,{"e":2,"f":1}],"d":2},"b":1}',
    )
  })

  it('sorts by code unit, not by locale', () => {
    // 'B' (0x42) sorts before 'a' (0x61) in code unit order; localeCompare would put 'a' first.
    expect(canonicalJson({ a: 1, B: 2 })).toBe('{"B":2,"a":1}')
  })

  it('drops properties whose value is undefined, as JSON.stringify does', () => {
    expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}')
  })

  it('keeps undefined array items as null, as JSON.stringify does', () => {
    expect(canonicalJson([1, undefined, 2])).toBe('[1,null,2]')
  })

  it('does not depend on the key order of the input', () => {
    const left = canonicalJson({ z: 1, a: [{ y: 2, x: 3 }] })
    const right = canonicalJson({ a: [{ x: 3, y: 2 }], z: 1 })

    expect(left).toBe(right)
  })

  it('writes a Date as its ISO string', () => {
    const at = new Date('2026-12-06T10:00:00.000Z')

    expect(canonicalJson({ supersededAt: at })).toBe('{"supersededAt":"2026-12-06T10:00:00.000Z"}')
    expect(canonicalJson(at)).toBe('"2026-12-06T10:00:00.000Z"')
  })

  it('writes no whitespace and keeps array order', () => {
    expect(canonicalJson([3, 1, { b: 1, a: 2 }])).toBe('[3,1,{"a":2,"b":1}]')
  })

  it('round-trips scalars through JSON.stringify', () => {
    const cases: Array<[unknown, string]> = [
      [null, 'null'],
      [true, 'true'],
      [false, 'false'],
      [0, '0'],
      [-1.5, '-1.5'],
      ['a"b', '"a\\"b"'],
      [[], '[]'],
      [{}, '{}'],
    ]

    for (const [value, expected] of cases) expect(canonicalJson(value)).toBe(expected)
  })
})
