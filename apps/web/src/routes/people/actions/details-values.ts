import {
  VersionPreviewBodySchema,
  type EmployeeAttributesPatch,
  type EmployeeVersion,
  type OverrideView,
  type TimelineChange,
  type VersionMode,
  type VersionPreviewBody,
} from '@foresight/contracts'
import { addDays } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { nearestVersion } from '../people-helpers'

// Pure helpers for the employee actions: the "Change details" form values, the patch they make,
// and the words for a list of policy changes and HR settings.

export const US = 'US'

/** Every field as a string; an empty string means "none" for the optional ones. */
export type DetailsValues = {
  mode: VersionMode
  validFrom: string
  validTo: string
  departmentId: string
  workLocationId: string
  country: string
  state: string
  employmentType: string
  payType: string
  positionType: string
  positionLevel: string
  workMode: string
  managerId: string
}

/** The version that covers `date`; without one, the nearest (a future hire, a leaver). */
export const versionOn = (versions: EmployeeVersion[], date: string) =>
  versions.find(
    (version) => version.validFrom <= date && (version.validTo === null || date < version.validTo),
  ) ??
  nearestVersion(versions, date) ??
  null

type AttributeValues = Omit<DetailsValues, 'mode' | 'validFrom' | 'validTo'>

export const attributeValuesOf = (version: EmployeeVersion | null): AttributeValues => ({
  departmentId: version?.departmentId ?? '',
  workLocationId: version?.workLocationId ?? '',
  country: version?.country ?? '',
  state: version?.state ?? '',
  employmentType: version?.employmentType ?? '',
  payType: version?.payType ?? '',
  positionType: version?.positionType ?? '',
  positionLevel: version ? String(version.positionLevel) : '',
  workMode: version?.workMode ?? '',
  managerId: version?.managerId ?? '',
})

export const detailsValuesOf = (version: EmployeeVersion | null, date: string): DetailsValues => ({
  mode: 'change',
  validFrom: date,
  validTo: '',
  ...attributeValuesOf(version),
})

const orNull = (value: string) => (value.trim() === '' ? null : value.trim())

/** The level as a whole number from 0 to 1000, or null when it is not one. */
export const levelOf = (text: string) => {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const level = Number(trimmed)
  return level <= 1000 ? level : null
}

const ATTRIBUTE_KEYS = [
  'departmentId',
  'workLocationId',
  'country',
  'state',
  'employmentType',
  'payType',
  'positionType',
  'positionLevel',
  'workMode',
  'managerId',
] as const

/** Only the attributes that differ from `base` (the server keeps the rest); null when one is invalid. */
export const changedAttributes = (
  values: DetailsValues,
  base: EmployeeVersion | null,
): EmployeeAttributesPatch | null => {
  const state = values.country === US ? (orNull(values.state)?.toUpperCase() ?? null) : null
  const level = levelOf(values.positionLevel)
  const next = {
    departmentId: orNull(values.departmentId),
    workLocationId: orNull(values.workLocationId),
    country: orNull(values.country),
    state,
    employmentType: orNull(values.employmentType),
    payType: orNull(values.payType),
    positionType: orNull(values.positionType),
    positionLevel: level,
    workMode: orNull(values.workMode),
    managerId: orNull(values.managerId),
  }
  const patch: Record<string, string | number | null> = {}
  for (const key of ATTRIBUTE_KEYS) {
    if (next[key] !== (base?.[key] ?? null)) patch[key] = next[key]
  }
  // The schema refuses a bad value (a level that is not a number), so the patch is typed here.
  const parsed = VersionPreviewBodySchema.shape.attributes.safeParse(patch)
  return parsed.success ? parsed.data : null
}

/** The preview body for the form, or null while the dates or the level are not valid yet. */
export const previewBodyOf = (
  values: DetailsValues,
  base: EmployeeVersion | null,
): VersionPreviewBody | null => {
  const attributes = changedAttributes(values, base)
  if (attributes === null || levelOf(values.positionLevel) === null) return null
  const parsed = VersionPreviewBodySchema.safeParse({
    mode: values.mode,
    validFrom: values.validFrom,
    validTo: values.mode === 'correction' && values.validTo !== '' ? values.validTo : null,
    attributes,
  })
  return parsed.success ? parsed.data : null
}

export type NamedChange = {
  key: string
  date: string
  categoryName: string
  from: string[]
  to: string[]
}

const policyNames = (ids: string[], lookups: Lookups) =>
  ids.map((id) => lookups.policies.get(id)?.name ?? 'A policy')

/** A preview's changes in words, by date then category name. */
export const namedChanges = (changes: TimelineChange[], lookups: Lookups): NamedChange[] =>
  changes
    .map((change) => ({
      key: `${change.categoryId}-${change.date}`,
      date: change.date,
      categoryName: lookups.categories.get(change.categoryId)?.name ?? 'A category',
      from: policyNames(change.fromPolicyIds, lookups),
      to: policyNames(change.toPolicyIds, lookups),
    }))
    .toSorted(
      (a, b) => a.date.localeCompare(b.date) || a.categoryName.localeCompare(b.categoryName),
    )

/** The HR settings of one category in force on `date`. */
export const settingsOn = (overrides: OverrideView[], categoryId: string, date: string) =>
  overrides.filter(
    (item) =>
      item.categoryId === categoryId &&
      item.validFrom <= date &&
      (item.validTo === null || date < item.validTo),
  )

/** "Set by HR: Bi-weekly" or "Removed by HR: Slack". */
export const settingLabel = (item: OverrideView, lookups: Lookups) => {
  const name = lookups.policies.get(item.policyId)?.name ?? 'a policy'
  return item.kind === 'pin' ? `Set by HR: ${name}` : `Removed by HR: ${name}`
}

/** The first day a setting can stop on: the day after it starts. */
export const firstStopDay = (item: OverrideView) => addDays(item.validFrom, 1)
