// One deterministic rendering of JSON values: object keys sorted by code unit (never by locale, so
// two machines always agree), no whitespace, dates as ISO strings. `changedFrom` compares content
// with it and `fingerprint` hashes it, so "did this row change" has exactly one answer.
export const canonicalJson = (value: unknown): string => serialize(value) ?? 'null'

const serialize = (value: unknown): string | undefined => {
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (Array.isArray(value)) return `[${value.map((item) => serialize(item) ?? 'null').join(',')}]`
  if (isRecord(value)) return serializeObject(value)
  // Strings, numbers, booleans and null go through JSON.stringify; undefined stays undefined so a
  // property holding it is dropped, exactly as JSON.stringify drops it.
  return JSON.stringify(value)
}

// Dates and arrays are handled above, so anything object-like left here is a plain object.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const serializeObject = (record: Record<string, unknown>): string => {
  const members = Object.keys(record)
    .toSorted(compareCodeUnits)
    .flatMap((key) => {
      const text = serialize(record[key])

      return text === undefined ? [] : [`${JSON.stringify(key)}:${text}`]
    })

  return `{${members.join(',')}}`
}

// The default Array#sort comparator: code units, so 'B' sorts before 'a'.
const compareCodeUnits = (left: string, right: string): number => {
  if (left < right) return -1

  return left > right ? 1 : 0
}
