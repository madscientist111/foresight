import {
  CreateEmployeeBodySchema,
  EmployeePreviewBodySchema,
  type CreateEmployeeBody,
  type EmployeePreviewBody,
  type WorkLocation,
} from '@foresight/contracts'
import { countryName } from '@/lib/format'

// The new-hire form keeps every field as a string (an empty string = not picked yet). These pure
// helpers turn it into the API bodies; a body is null until the contract schema accepts it.

export type HireValues = {
  fullName: string
  email: string
  validFrom: string
  employmentType: string
  payType: string
  country: string
  state: string
  workLocationId: string
  departmentId: string
  positionType: string
  positionLevel: string
  workMode: string
  managerId: string
}

export const emptyHire = (today: string): HireValues => ({
  fullName: '',
  email: '',
  validFrom: today,
  employmentType: '',
  payType: '',
  country: '',
  state: '',
  workLocationId: '',
  departmentId: '',
  positionType: '',
  positionLevel: '50',
  workMode: '',
  managerId: '',
})

export const US = 'US'

/** States are free text; for the United States the form suggests the two-letter codes. */
export const US_STATES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA',
  'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM',
  'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA',
  'WV', 'WI', 'WY',
] // prettier-ignore

const BASE_COUNTRIES = ['US', 'GB', 'DE']

/** The countries offices are in, plus the three the company hires in most, by name. */
export const countryOptions = (locations: WorkLocation[]) =>
  [...new Set([...BASE_COUNTRIES, ...locations.map((location) => location.country)])]
    .map((code) => ({ value: code, label: countryName(code) }))
    .toSorted((a, b) => a.label.localeCompare(b.label))

const orUndefined = (value: string) => (value === '' ? undefined : value)

const attributesOf = (values: HireValues) => {
  const state = values.country === US ? values.state.trim().toUpperCase() : ''
  return {
    employmentType: orUndefined(values.employmentType),
    payType: orUndefined(values.payType),
    country: orUndefined(values.country),
    state: state === '' ? null : state,
    departmentId: orUndefined(values.departmentId),
    workLocationId: values.workLocationId === '' ? null : values.workLocationId,
    positionType: orUndefined(values.positionType),
    positionLevel: values.positionLevel.trim() === '' ? undefined : Number(values.positionLevel),
    workMode: orUndefined(values.workMode),
    managerId: values.managerId === '' ? null : values.managerId,
  }
}

/** The live preview body, or null while an attribute is missing or invalid. */
export const previewBodyOf = (values: HireValues): EmployeePreviewBody | null => {
  const parsed = EmployeePreviewBodySchema.safeParse({
    attributes: attributesOf(values),
    validFrom: values.validFrom,
  })
  return parsed.success ? parsed.data : null
}

/** The create body for the preview HR saw, or null while name or email is not valid yet. */
export const createBodyOf = (
  values: HireValues,
  preview: EmployeePreviewBody,
  fingerprint: string,
): CreateEmployeeBody | null => {
  const parsed = CreateEmployeeBodySchema.safeParse({
    fullName: values.fullName.trim(),
    email: values.email.trim(),
    attributes: preview.attributes,
    validFrom: preview.validFrom,
    fingerprint,
  })
  return parsed.success ? parsed.data : null
}

export const nameError = (value: string) => (value.trim() ? undefined : 'Enter their full name.')

export const emailError = (value: string) => {
  if (!value.trim()) return 'Enter their work email.'
  return CreateEmployeeBodySchema.shape.email.safeParse(value.trim()).success
    ? undefined
    : 'Enter an email like name@company.com.'
}
