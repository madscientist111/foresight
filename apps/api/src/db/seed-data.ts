import type { EmployeeAttrs } from './builders.js'

/** The demo company: one fixed id so every demo and test can point at the same Acme Inc. */
export const SEED_COMPANY_ID = '01938a5c-0000-7000-8000-00000000ac3e'
export const SEED_COMPANY_NAME = 'Acme Inc'
export const SEED_TIMEZONE = 'America/Los_Angeles'

/** Every category default starts on the same day; the demo is more about changes after it. */
export const SEED_DEFAULT_VALID_FROM = '2020-01-01'

export const SEED_DEPARTMENTS = ['Engineering', 'Sales', 'People', 'Finance'] as const
export type SeedDepartmentName = (typeof SEED_DEPARTMENTS)[number]

export type SeedWorkLocation = { name: string; country: string; state: string | null }
export const SEED_WORK_LOCATIONS: SeedWorkLocation[] = [
  { name: 'SF HQ', country: 'US', state: 'CA' },
  { name: 'Austin', country: 'US', state: 'TX' },
  { name: 'London', country: 'GB', state: null },
  { name: 'Berlin', country: 'DE', state: null },
]

export const SEED_GROUPS = ['Security champions', 'Figma beta'] as const
export type SeedGroupName = (typeof SEED_GROUPS)[number]

export type SeedPolicy = { name: string; config: Record<string, unknown> }

export type SeedCategory = {
  key: string
  name: string
  cardinality: 'one' | 'many'
  policies: SeedPolicy[]
  /** Policy name inside this category, or null when the category has no default. */
  defaultPolicy: string | null
}

export const SEED_CATEGORIES: SeedCategory[] = [
  {
    key: 'pay_schedule',
    name: 'Pay schedule',
    cardinality: 'one',
    policies: [
      { name: 'Weekly', config: {} },
      { name: 'Bi-weekly', config: {} },
      { name: 'Semi-monthly', config: {} },
      { name: 'Monthly', config: {} },
    ],
    defaultPolicy: 'Monthly',
  },
  {
    key: 'vacation',
    name: 'Vacation',
    cardinality: 'one',
    policies: [
      { name: '15 days', config: { days: 15 } },
      { name: '20 days', config: { days: 20 } },
      { name: 'Executive flexible', config: { flexible: true } },
    ],
    defaultPolicy: '15 days',
  },
  {
    key: 'holiday_calendar',
    name: 'Holiday calendar',
    cardinality: 'one',
    policies: [
      { name: 'US holidays', config: {} },
      { name: 'UK holidays', config: {} },
    ],
    defaultPolicy: null,
  },
  {
    key: 'app_access',
    name: 'App access',
    cardinality: 'many',
    policies: [
      { name: 'Slack', config: {} },
      { name: 'GitHub', config: {} },
      { name: 'Figma', config: {} },
      { name: 'Salesforce', config: {} },
    ],
    defaultPolicy: null,
  },
  {
    key: 'trainings',
    name: 'Trainings',
    cardinality: 'many',
    policies: [
      { name: 'Security basics', config: {} },
      { name: 'CA meal break', config: {} },
      { name: 'Manager training', config: {} },
    ],
    defaultPolicy: null,
  },
]

export type SeedConditionValue = string | number | boolean

/**
 * A rule condition. `department_id` and `group` values are the seed's department/group names;
 * `seed.ts` swaps them for the ids written in this run.
 */
export type SeedCondition = {
  field: string
  operator: string
  value: SeedConditionValue | SeedConditionValue[]
}

export type SeedRuleVersion = {
  version: number
  validFrom: string
  validTo?: string | null
  priority: number | null
  /** `<category key>/<policy name>` references. */
  policies: string[]
  include: SeedCondition[][]
  exclude?: SeedCondition[][]
}

export type SeedRule = { name: string; versions: SeedRuleVersion[] }

const ruleVersion = (
  spec: Omit<SeedRuleVersion, 'version' | 'validFrom' | 'validTo' | 'priority'> & {
    priority?: number | null
    validTo?: string | null
  },
): SeedRuleVersion => ({
  version: 1,
  validFrom: '2020-01-01',
  validTo: spec.validTo ?? null,
  priority: spec.priority ?? null,
  policies: spec.policies,
  include: spec.include,
  exclude: spec.exclude ?? [],
})

export const SEED_RULES: SeedRule[] = [
  {
    name: 'California semi-monthly',
    versions: [
      ruleVersion({
        policies: ['pay_schedule/Semi-monthly'],
        include: [
          [
            { field: 'country', operator: 'is', value: 'US' },
            { field: 'state', operator: 'is', value: 'CA' },
            { field: 'pay_type', operator: 'is', value: 'salaried' },
          ],
        ],
      }),
    ],
  },
  {
    name: 'US bi-weekly',
    versions: [
      ruleVersion({
        validTo: '2024-01-01',
        policies: ['pay_schedule/Bi-weekly'],
        include: [[{ field: 'country', operator: 'is', value: 'US' }]],
      }),
      {
        version: 2,
        validFrom: '2024-01-01',
        validTo: null,
        priority: 10,
        policies: ['pay_schedule/Bi-weekly'],
        include: [[{ field: 'country', operator: 'is', value: 'US' }]],
      },
    ],
  },
  {
    name: 'US hourly weekly',
    versions: [
      ruleVersion({
        policies: ['pay_schedule/Weekly'],
        include: [
          [
            { field: 'country', operator: 'is', value: 'US' },
            { field: 'pay_type', operator: 'is', value: 'hourly' },
          ],
        ],
      }),
    ],
  },
  {
    name: 'Contractor monthly',
    versions: [
      ruleVersion({
        policies: ['pay_schedule/Monthly'],
        include: [[{ field: 'employment_type', operator: 'is', value: 'contractor' }]],
      }),
    ],
  },
  {
    name: 'Two-year vacation',
    versions: [
      ruleVersion({
        priority: 5,
        policies: ['vacation/20 days'],
        include: [[{ field: 'tenure_months', operator: 'gte', value: 24 }]],
      }),
    ],
  },
  {
    name: 'Executive vacation',
    versions: [
      ruleVersion({
        priority: 1,
        policies: ['vacation/Executive flexible'],
        include: [[{ field: 'position_level', operator: 'gte', value: 80 }]],
      }),
    ],
  },
  {
    name: 'US holidays',
    versions: [
      ruleVersion({
        policies: ['holiday_calendar/US holidays'],
        include: [[{ field: 'country', operator: 'is', value: 'US' }]],
      }),
    ],
  },
  {
    name: 'UK holidays',
    versions: [
      ruleVersion({
        policies: ['holiday_calendar/UK holidays'],
        include: [[{ field: 'country', operator: 'is', value: 'GB' }]],
      }),
    ],
  },
  {
    name: 'Everyone basics',
    versions: [
      ruleVersion({
        policies: ['app_access/Slack', 'trainings/Security basics'],
        include: [[]],
      }),
    ],
  },
  {
    name: 'Engineering tools',
    versions: [
      ruleVersion({
        policies: ['app_access/GitHub'],
        include: [[{ field: 'department_id', operator: 'is', value: 'Engineering' }]],
        exclude: [[{ field: 'employment_type', operator: 'is', value: 'contractor' }]],
      }),
    ],
  },
  {
    name: 'Design tools',
    versions: [
      ruleVersion({
        policies: ['app_access/Figma'],
        include: [
          [
            { field: 'department_id', operator: 'is', value: 'Engineering' },
            { field: 'position_level', operator: 'gte', value: 60 },
          ],
          [{ field: 'group', operator: 'is', value: 'Figma beta' }],
        ],
      }),
    ],
  },
  {
    name: 'Sales tools',
    versions: [
      ruleVersion({
        policies: ['app_access/Salesforce'],
        include: [[{ field: 'department_id', operator: 'is', value: 'Sales' }]],
      }),
    ],
  },
  {
    name: 'CA meal break',
    versions: [
      ruleVersion({
        policies: ['trainings/CA meal break'],
        include: [
          [
            { field: 'state', operator: 'is', value: 'CA' },
            { field: 'pay_type', operator: 'is', value: 'hourly' },
          ],
        ],
      }),
    ],
  },
  {
    name: 'Manager training',
    versions: [
      ruleVersion({
        policies: ['trainings/Manager training'],
        include: [[{ field: 'manages_anyone', operator: 'is', value: true }]],
      }),
    ],
  },
]

/** A full first version, or only what changed in a later one (the builder inherits the rest). */
export type SeedEmployeeVersion = {
  validFrom: string
  validTo?: string | null
  employmentType?: EmployeeAttrs['employmentType']
  payType?: EmployeeAttrs['payType']
  country?: string
  state?: string | null
  department?: SeedDepartmentName
  workLocation?: string | null
  positionType?: EmployeeAttrs['positionType']
  positionLevel?: number
  workMode?: EmployeeAttrs['workMode']
  manager?: string | null
  hireDate?: string
}

export type SeedEmployee = {
  fullName: string
  email: string
  versions: SeedEmployeeVersion[]
}

const employee = (
  fullName: string,
  email: string,
  version: SeedEmployeeVersion,
  extraVersions: SeedEmployeeVersion[] = [],
): SeedEmployee => ({ fullName, email, versions: [version, ...extraVersions] })

export const SEED_EMPLOYEES: SeedEmployee[] = [
  employee('Grace Chen', 'grace@acme.test', {
    validFrom: '2019-01-15',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'CA',
    department: 'People',
    workLocation: 'SF HQ',
    positionType: 'manager',
    positionLevel: 90,
    workMode: 'office',
    manager: null,
    hireDate: '2019-01-15',
  }),
  employee('Ana Garcia', 'ana@acme.test', {
    validFrom: '2021-05-10',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'CA',
    department: 'Engineering',
    workLocation: 'SF HQ',
    positionType: 'manager',
    positionLevel: 70,
    workMode: 'hybrid',
    manager: 'Grace Chen',
    hireDate: '2021-05-10',
  }),
  employee('Raj Mehta', 'raj@acme.test', {
    validFrom: '2020-08-17',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'NY',
    department: 'Engineering',
    workLocation: null,
    positionType: 'manager',
    positionLevel: 75,
    workMode: 'remote',
    manager: 'Grace Chen',
    hireDate: '2020-08-17',
  }),
  employee('Carlos Ruiz', 'carlos@acme.test', {
    validFrom: '2022-01-10',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'TX',
    department: 'Sales',
    workLocation: 'Austin',
    positionType: 'manager',
    positionLevel: 70,
    workMode: 'office',
    manager: 'Grace Chen',
    hireDate: '2022-01-10',
  }),
  employee('Fatima Noor', 'fatima@acme.test', {
    validFrom: '2021-11-01',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'CA',
    department: 'Finance',
    workLocation: 'SF HQ',
    positionType: 'manager',
    positionLevel: 70,
    workMode: 'hybrid',
    manager: 'Grace Chen',
    hireDate: '2021-11-01',
  }),
  employee('Dana Kim', 'dana@acme.test', {
    validFrom: '2025-02-03',
    employmentType: 'full_time',
    payType: 'hourly',
    country: 'US',
    state: 'CA',
    department: 'Engineering',
    workLocation: 'SF HQ',
    positionType: 'ic',
    positionLevel: 40,
    workMode: 'office',
    manager: 'Ana Garcia',
    hireDate: '2025-02-03',
  }),
  employee(
    'Priya Sharma',
    'priya@acme.test',
    {
      validFrom: '2023-03-01',
      employmentType: 'full_time',
      payType: 'salaried',
      country: 'US',
      state: 'CA',
      department: 'Sales',
      workLocation: 'SF HQ',
      positionType: 'ic',
      positionLevel: 60,
      workMode: 'hybrid',
      manager: 'Carlos Ruiz',
      hireDate: '2023-03-01',
    },
    [
      {
        validFrom: '2024-06-01',
        department: 'Engineering',
        manager: 'Raj Mehta',
      },
    ],
  ),
  employee('Sam Lee', 'sam@acme.test', {
    validFrom: '2024-12-07',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'TX',
    department: 'Sales',
    workLocation: 'Austin',
    positionType: 'ic',
    positionLevel: 50,
    workMode: 'office',
    manager: 'Carlos Ruiz',
    hireDate: '2024-12-07',
  }),
  employee('Omar Haddad', 'omar@acme.test', {
    validFrom: '2024-09-02',
    employmentType: 'contractor',
    payType: 'salaried',
    country: 'US',
    state: 'TX',
    department: 'Finance',
    workLocation: 'Austin',
    positionType: 'ic',
    positionLevel: 30,
    workMode: 'remote',
    manager: 'Fatima Noor',
    hireDate: '2024-09-02',
  }),
  employee('Nina Petrova', 'nina@acme.test', {
    validFrom: '2027-01-05',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'CA',
    department: 'Engineering',
    workLocation: 'SF HQ',
    positionType: 'ic',
    positionLevel: 50,
    workMode: 'office',
    manager: 'Raj Mehta',
    hireDate: '2027-01-05',
  }),
  employee('Lukas Weber', 'lukas@acme.test', {
    validFrom: '2023-09-04',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'DE',
    state: null,
    department: 'Engineering',
    workLocation: 'Berlin',
    positionType: 'ic',
    positionLevel: 60,
    workMode: 'office',
    manager: 'Raj Mehta',
    hireDate: '2023-09-04',
  }),
  employee('Maya Patel', 'maya@acme.test', {
    validFrom: '2022-06-13',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'GB',
    state: null,
    department: 'Sales',
    workLocation: 'London',
    positionType: 'ic',
    positionLevel: 55,
    workMode: 'hybrid',
    manager: 'Carlos Ruiz',
    hireDate: '2022-06-13',
  }),
  employee('Tom Rivera', 'tom@acme.test', {
    validFrom: '2022-04-01',
    validTo: '2026-10-01',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'TX',
    department: 'Sales',
    workLocation: 'Austin',
    positionType: 'ic',
    positionLevel: 45,
    workMode: 'office',
    manager: 'Carlos Ruiz',
    hireDate: '2022-04-01',
  }),
  employee('Ethan Brooks', 'ethan@acme.test', {
    validFrom: '2024-11-18',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'NY',
    department: 'Engineering',
    workLocation: null,
    positionType: 'ic',
    positionLevel: 55,
    workMode: 'remote',
    manager: 'Raj Mehta',
    hireDate: '2024-11-18',
  }),
  employee('Olivia Park', 'olivia@acme.test', {
    validFrom: '2025-06-02',
    employmentType: 'part_time',
    payType: 'hourly',
    country: 'US',
    state: 'CA',
    department: 'People',
    workLocation: 'SF HQ',
    positionType: 'ic',
    positionLevel: 35,
    workMode: 'office',
    manager: 'Grace Chen',
    hireDate: '2025-06-02',
  }),
  employee('Leo Martins', 'leo@acme.test', {
    validFrom: '2026-06-15',
    employmentType: 'intern',
    payType: 'hourly',
    country: 'US',
    state: 'CA',
    department: 'Engineering',
    workLocation: 'SF HQ',
    positionType: 'ic',
    positionLevel: 10,
    workMode: 'office',
    manager: 'Raj Mehta',
    hireDate: '2026-06-15',
  }),
  employee('Hannah Schultz', 'hannah@acme.test', {
    validFrom: '2023-02-20',
    employmentType: 'full_time',
    payType: 'hourly',
    country: 'US',
    state: 'TX',
    department: 'Sales',
    workLocation: 'Austin',
    positionType: 'ic',
    positionLevel: 40,
    workMode: 'office',
    manager: 'Carlos Ruiz',
    hireDate: '2023-02-20',
  }),
  employee('Ben Okafor', 'ben@acme.test', {
    validFrom: '2025-01-06',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'NY',
    department: 'Finance',
    workLocation: null,
    positionType: 'ic',
    positionLevel: 50,
    workMode: 'remote',
    manager: 'Fatima Noor',
    hireDate: '2025-01-06',
  }),
  employee('Zoe Adams', 'zoe@acme.test', {
    validFrom: '2024-03-11',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'CA',
    department: 'People',
    workLocation: 'SF HQ',
    positionType: 'ic',
    positionLevel: 60,
    workMode: 'hybrid',
    manager: 'Grace Chen',
    hireDate: '2024-03-11',
  }),
  employee('Kenji Tanaka', 'kenji@acme.test', {
    validFrom: '2022-10-03',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'CA',
    department: 'Engineering',
    workLocation: 'SF HQ',
    positionType: 'ic',
    positionLevel: 65,
    workMode: 'office',
    manager: 'Raj Mehta',
    hireDate: '2022-10-03',
  }),
]

export type SeedMembership = {
  employee: string
  group: SeedGroupName
  validFrom: string
  validTo?: string | null
}

export const SEED_MEMBERSHIPS: SeedMembership[] = [
  { employee: 'Sam Lee', group: 'Figma beta', validFrom: '2024-12-07' },
  { employee: 'Ethan Brooks', group: 'Security champions', validFrom: '2025-03-01' },
]

export type SeedOverride = {
  employee: string
  /** `<category key>/<policy name>`. */
  policy: string
  kind: 'pin' | 'block'
  validFrom: string
  validTo?: string | null
  reason: string
}

export const SEED_OVERRIDES: SeedOverride[] = [
  {
    employee: 'Omar Haddad',
    policy: 'pay_schedule/Monthly',
    kind: 'pin',
    validFrom: '2025-01-01',
    reason: 'contract says monthly',
  },
  {
    employee: 'Sam Lee',
    policy: 'app_access/Figma',
    kind: 'block',
    validFrom: '2026-01-01',
    reason: 'licence review',
  },
]

// ---- Logins and the second company (step 4) ----

import type { Role } from '../api/context.js'

export const SEED_COMPANY_SLUG = 'acme'

/** The demo password every seed login has. */
export const SEED_PASSWORD = 'foresight-demo'

/** A second company, so switching the active company has something to switch to. */
export const GLOBEX_COMPANY_ID = '01938a5c-0000-7000-8000-000000000b1e'
export const GLOBEX_COMPANY_NAME = 'Globex'
export const GLOBEX_COMPANY_SLUG = 'globex'
export const GLOBEX_TIMEZONE = 'Europe/London'

/** Globex's two employees: enough to see a company boundary, no rules or reference data. */
export const GLOBEX_EMPLOYEES: SeedEmployee[] = [
  employee('Alice Moore', 'alice@globex.test', {
    validFrom: '2023-01-01',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'GB',
    state: null,
    workLocation: null,
    positionType: 'ic',
    positionLevel: 55,
    workMode: 'hybrid',
    manager: null,
    hireDate: '2023-01-01',
  }),
  employee('Ben Carter', 'ben@globex.test', {
    validFrom: '2023-01-01',
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'GB',
    state: null,
    workLocation: null,
    positionType: 'ic',
    positionLevel: 50,
    workMode: 'office',
    manager: null,
    hireDate: '2023-01-01',
  }),
]

export type SeedUserMembership = {
  companyId: string
  role: Role
  /** The employee row in that company this login belongs to, when there is one. */
  employeeEmail?: string
}

export type SeedUser = { email: string; name: string; memberships: SeedUserMembership[] }

export const SEED_USERS: SeedUser[] = [
  {
    email: 'hr@acme.test',
    name: 'Hana Ito',
    memberships: [{ companyId: SEED_COMPANY_ID, role: 'hr_admin' }],
  },
  {
    email: 'owner@acme.test',
    name: 'Grace Chen',
    memberships: [{ companyId: SEED_COMPANY_ID, role: 'owner', employeeEmail: 'grace@acme.test' }],
  },
  {
    email: 'priya@acme.test',
    name: 'Priya Sharma',
    memberships: [
      { companyId: SEED_COMPANY_ID, role: 'employee', employeeEmail: 'priya@acme.test' },
    ],
  },
  {
    email: 'sam@acme.test',
    name: 'Sam Lee',
    memberships: [{ companyId: SEED_COMPANY_ID, role: 'employee', employeeEmail: 'sam@acme.test' }],
  },
  {
    email: 'hr@globex.test',
    name: 'Gil Bates',
    memberships: [{ companyId: GLOBEX_COMPANY_ID, role: 'hr_admin' }],
  },
  {
    email: 'multi@acme.test',
    name: 'Morgan Lee',
    memberships: [
      { companyId: SEED_COMPANY_ID, role: 'hr_admin' },
      { companyId: GLOBEX_COMPANY_ID, role: 'hr_admin' },
    ],
  },
]
