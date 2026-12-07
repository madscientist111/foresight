import type {
  CategoryListQuery,
  DepartmentListQuery,
  EmployeeDetailQuery,
  EmployeeListQuery,
  EmployeeVersionsQuery,
  EventListQuery,
  GroupListQuery,
  JobListQuery,
  PolicyHoldersQuery,
  PolicyListQuery,
  WorkLocationListQuery,
} from '@foresight/contracts'

// Every key starts with its resource root, so `invalidateQueries({ queryKey: ['employees'] })`
// reaches every list, detail and preview under it. List keys carry the full list state.

// Query shapes for resources whose contracts land in a later step (rules, overrides) or that
// are POST bodies (previews): any plain object keeps the key serialisable.
type LooseQuery = Record<string, unknown>

export const queryKeys = {
  me: ['me'] as const,
  health: ['health'] as const,
  companies: ['companies'] as const,
  mePolicies: (date: string | undefined) => ['me', 'policies', date] as const,
  reference: {
    all: ['reference'] as const,
    departments: (q: Partial<DepartmentListQuery>) => ['reference', 'departments', q] as const,
    workLocations: (q: Partial<WorkLocationListQuery>) =>
      ['reference', 'work-locations', q] as const,
    groups: (q: Partial<GroupListQuery>) => ['reference', 'groups', q] as const,
    categories: (q: Partial<CategoryListQuery>) => ['reference', 'categories', q] as const,
    policies: (q: Partial<PolicyListQuery>) => ['reference', 'policies', q] as const,
    ruleFields: ['reference', 'rule-fields'] as const,
    categoryDefaults: (categoryId: string) =>
      ['reference', 'category-defaults', categoryId] as const,
    groupMembers: (groupId: string, asOf: string | undefined) =>
      ['reference', 'group-members', groupId, asOf] as const,
  },
  employees: {
    all: ['employees'] as const,
    list: (q: Partial<EmployeeListQuery>) => ['employees', 'list', q] as const,
    detail: (id: string, q: Partial<EmployeeDetailQuery>) =>
      ['employees', 'detail', id, q] as const,
    versions: (id: string, q: Partial<EmployeeVersionsQuery>) =>
      ['employees', 'versions', id, q] as const,
    policies: (id: string, date: string | undefined) =>
      ['employees', 'policies', id, date] as const,
    explain: (id: string, categoryId: string, date: string | undefined) =>
      ['employees', 'explain', id, categoryId, date] as const,
    history: (id: string, categoryId: string | null) =>
      ['employees', 'history', id, categoryId] as const,
    overrides: (id: string, q: LooseQuery) => ['employees', 'overrides', id, q] as const,
    preview: (body: LooseQuery) => ['employees', 'preview', body] as const,
  },
  attention: (date: string | undefined) => ['attention', date] as const,
  notices: (date: string | undefined) => ['notices', date] as const,
  jobs: {
    all: ['jobs'] as const,
    list: (q: Partial<JobListQuery>) => ['jobs', 'list', q] as const,
    detail: (id: string) => ['jobs', 'detail', id] as const,
  },
  rules: {
    all: ['rules'] as const,
    list: (q: LooseQuery) => ['rules', 'list', q] as const,
    detail: (id: string) => ['rules', 'detail', id] as const,
    versions: (id: string) => ['rules', 'versions', id] as const,
    preview: (body: LooseQuery) => ['rules', 'preview', body] as const,
  },
  policyHolders: (policyId: string, q: Partial<PolicyHoldersQuery>) =>
    ['policy-holders', policyId, q] as const,
  events: (q: Partial<EventListQuery>) => ['events', q] as const,
}
