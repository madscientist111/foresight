import type { IsoDate } from '../lib/dates.js'
import type {
  Cardinality,
  CategoryDecision,
  EmployeeSnapshot,
  Override,
  RuleVersion,
} from '../resolver/types.js'

export type CompanyContext = {
  categories: { id: string; key: string; cardinality: Cardinality }[]
  defaults: { categoryId: string; policyId: string; validFrom: IsoDate; validTo: IsoDate | null }[] // current rows only
  ruleVersions: RuleVersion[] // ALL current (not superseded) versions of all rules, any dates
}

export type EmployeeTimeline = {
  employeeId: string
  versions: (EmployeeSnapshot & {
    versionId: string
    validFrom: IsoDate
    validTo: IsoDate | null
  })[] // current rows, sorted by validFrom
  memberships: { groupId: string; validFrom: IsoDate; validTo: IsoDate | null }[]
  overrides: (Override & { validFrom: IsoDate; validTo: IsoDate | null })[]
  reportRanges: { validFrom: IsoDate; validTo: IsoDate | null }[] // ranges of OTHER employees' current versions whose managerId is this employee
}

export type TimelineVersion = EmployeeTimeline['versions'][number]

export type Segment = {
  categoryId: string
  policyId: string
  source: 'rule' | 'override' | 'default'
  validFrom: IsoDate
  validTo: IsoDate | null
  reason: CategoryDecision // decision on the segment's latest resolved date; explains today when open
}

export type PolicySetsAtDate = {
  date: IsoDate
  categories: { categoryId: string; policyIds: string[] }[]
}
