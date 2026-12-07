import type { AssignmentHistory, EmployeeVersion } from '@foresight/contracts'
import { addDays, countryName, formatDate } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { fieldLabel, valueLabel } from '@/lib/vocabulary'

// Pure helpers for the People screens: words for a person's location, status and record changes.

type LocationFacts = Pick<EmployeeVersion, 'workLocationId' | 'country' | 'state'>

/** The list's Location column: the office name, or "Remote, United States" without one. */
export const listLocationText = (version: LocationFacts, lookups?: Lookups) => {
  const name = version.workLocationId ? lookups?.workLocations.get(version.workLocationId) : null
  return name ?? `Remote, ${countryName(version.country)}`
}

/** The header chip: the office name, or "CA, United States" without one. */
export const headerLocationText = (version: LocationFacts, lookups?: Lookups) => {
  const name = version.workLocationId ? lookups?.workLocations.get(version.workLocationId) : null
  if (name) return name
  const country = countryName(version.country)
  return version.state ? `${version.state}, ${country}` : country
}

const byValidFrom = (versions: EmployeeVersion[]) =>
  versions.toSorted((a, b) => a.validFrom.localeCompare(b.validFrom))

/** Why a person has no record on `date`: "Starts 5 Jan 2027" or "Left on 30 Sep 2026". */
export const notEmployedText = (versions: EmployeeVersion[], date: string) => {
  const sorted = byValidFrom(versions)
  const first = sorted[0]
  const last = sorted.at(-1)
  if (first && date < first.validFrom) return `Starts ${formatDate(first.validFrom)}`
  if (last?.validTo && date >= last.validTo)
    return `Left on ${formatDate(addDays(last.validTo, -1))}`
  return 'Not employed on this date'
}

/** The version to describe when none covers `date`: the first one ahead, else the last one. */
export const nearestVersion = (versions: EmployeeVersion[], date: string) => {
  const sorted = byValidFrom(versions)
  return sorted.find((version) => version.validFrom > date) ?? sorted.at(-1) ?? null
}

const TRACKED = [
  'departmentId',
  'workLocationId',
  'managerId',
  'employmentType',
  'payType',
  'positionType',
  'positionLevel',
  'workMode',
  'country',
  'state',
] as const

type Tracked = (typeof TRACKED)[number]

const attributeText = (field: Tracked, value: string | number | null, lookups?: Lookups) => {
  if (value === null) return 'None'
  if (field === 'state' || field === 'positionLevel') return String(value)
  return valueLabel(field, value, lookups)
}

export type VersionChange = { field: string; label: string; from: string; to: string }

/** What changed between two versions, in words ("Department": Sales -> Engineering). */
export const versionChanges = (
  previous: EmployeeVersion,
  next: EmployeeVersion,
  lookups?: Lookups,
): VersionChange[] =>
  TRACKED.filter((field) => previous[field] !== next[field]).map((field) => ({
    field,
    label: fieldLabel(field),
    from: attributeText(field, previous[field], lookups),
    to: attributeText(field, next[field], lookups),
  }))

/** Newest first, each with the changes from the version before it (none for the first). */
export const recordHistory = (versions: EmployeeVersion[], lookups?: Lookups) => {
  const sorted = byValidFrom(versions)
  return sorted
    .map((version, index) => {
      const previous = sorted[index - 1]
      return { version, changes: previous ? versionChanges(previous, version, lookups) : null }
    })
    .toReversed()
}

type Assignment = AssignmentHistory['assignments'][number]

export type PolicyTimelineEntry = {
  key: string
  date: string
  categoryId: string
  /** `start`: the first policy in the category ("Started with X"); else old -> new. */
  kind: 'start' | 'change'
  from: string[]
  to: string[]
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

const unique = (values: string[]) => [...new Set(values)]

/**
 * A person's policy history in words, built from the stored ranges `[validFrom, validTo)`: one
 * entry per category and date where the set of policies held changes, newest first. The first
 * range is "Started with"; a range that ends with nothing after it reads "X -> No policy", unless
 * the person's employment ended that day (`employmentEnd`, exclusive).
 */
export const policyTimeline = (
  assignments: Assignment[],
  employmentEnd: string | null,
): PolicyTimelineEntry[] => {
  const categoryIds = unique(assignments.map((assignment) => assignment.categoryId))
  const entries = categoryIds.flatMap((categoryId) => {
    const ranges = assignments.filter((assignment) => assignment.categoryId === categoryId)
    const boundaries = unique(
      ranges.flatMap((range) =>
        range.validTo ? [range.validFrom, range.validTo] : [range.validFrom],
      ),
    ).toSorted()
    const heldBefore = (day: string) =>
      ranges.filter(
        (range) => range.validFrom < day && (range.validTo === null || range.validTo >= day),
      )
    const heldOn = (day: string) =>
      ranges.filter(
        (range) => range.validFrom <= day && (range.validTo === null || range.validTo > day),
      )
    const names = (held: Assignment[]) => unique(held.map((range) => range.policyName))
    return boundaries.flatMap((date, index): PolicyTimelineEntry[] => {
      const before = heldBefore(date)
      const after = heldOn(date)
      const beforeIds = unique(before.map((range) => range.policyId))
      const afterIds = unique(after.map((range) => range.policyId))
      if (sameSet(beforeIds, afterIds)) return []
      if (after.length === 0 && employmentEnd !== null && date >= employmentEnd) return []
      const kind = index === 0 && before.length === 0 ? 'start' : 'change'
      return [
        {
          key: `${categoryId}-${date}`,
          date,
          categoryId,
          kind,
          from: names(before),
          to: names(after),
        },
      ]
    })
  })
  return entries.toSorted((a, b) => b.date.localeCompare(a.date))
}

/** The exclusive end of employment, or null while the last record is open. */
export const employmentEnd = (versions: EmployeeVersion[]) =>
  byValidFrom(versions).at(-1)?.validTo ?? null
