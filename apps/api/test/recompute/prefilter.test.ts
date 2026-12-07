import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/db/client.js'
import { listEmployeeIdsMatchingVersionFilter } from '../../src/db/queries/employee_versions.queries.js'
import { versionPrefilter } from '../../src/recompute/affected.js'
import type { Condition, ConditionGroup, Operator, RuleField } from '../../src/resolver/types.js'
import { createFixtures, type Fixtures } from '../fixtures/index.js'
import { createTestDb } from '../helpers/db.js'
import { sortedIds } from './helpers.js'

// The window a rule job asks about: the company's whole life up to the pinned demo date.
const RANGE = { from: '2020-01-01', to: '2026-12-06' }

type PersonKey = 'alice' | 'bob' | 'cleo' | 'dmitri' | 'erin'
type DepartmentKey = 'engineering' | 'sales' | 'people' | 'finance'

const EVERYONE: PersonKey[] = ['alice', 'bob', 'cleo', 'dmitri', 'erin']

type PersonSpec = {
  key: PersonKey
  validFrom: string
  country: string
  state: string | null
  department: DepartmentKey
  positionLevel: number
  employmentType?: 'full_time' | 'part_time' | 'contractor'
  payType?: 'salaried' | 'hourly'
}

// One current version each, so an answer names a person. Hired on their version's start date.
const PEOPLE: PersonSpec[] = [
  {
    key: 'alice',
    validFrom: '2020-02-01',
    country: 'US',
    state: 'CA',
    department: 'engineering',
    positionLevel: 70,
  },
  {
    key: 'bob',
    validFrom: '2024-03-01',
    country: 'US',
    state: 'TX',
    department: 'sales',
    positionLevel: 45,
    payType: 'hourly',
  },
  {
    key: 'cleo',
    validFrom: '2024-07-01',
    country: 'US',
    state: null,
    department: 'people',
    positionLevel: 80,
    employmentType: 'contractor',
  },
  {
    key: 'dmitri',
    validFrom: '2022-05-01',
    country: 'DE',
    state: null,
    department: 'finance',
    positionLevel: 60,
  },
  {
    key: 'erin',
    validFrom: '2019-06-01',
    country: 'GB',
    state: null,
    department: 'engineering',
    positionLevel: 55,
    employmentType: 'part_time',
  },
]

type Scenario = {
  companyId: string
  personId: (key: PersonKey) => string
  departments: Record<DepartmentKey, string>
  groupId: string
}

const condition = (
  field: RuleField,
  operator: Operator,
  values: Condition['values'],
): Condition => ({ field, operator, values })

const include = (...conditions: Condition[]): ConditionGroup => ({ kind: 'include', conditions })

const exclude = (...conditions: Condition[]): ConditionGroup => ({ kind: 'exclude', conditions })

type PrefilterCase = {
  name: string
  groups: (scenario: Scenario) => ConditionGroup[]
  expected: PersonKey[]
}

// Each row is one rule version's groups and the people the prefilter must keep for the rule job.
const CASES: PrefilterCase[] = [
  {
    name: 'a rule with no include group matches nobody',
    groups: () => [],
    expected: [],
  },
  {
    name: 'a rule with only an exclude group matches nobody',
    groups: () => [exclude(condition('state', 'is', ['CA']))],
    expected: [],
  },
  {
    name: 'one empty include group matches everyone',
    groups: () => [include()],
    expected: EVERYONE,
  },
  {
    name: 'an empty include group beside a narrow one still matches everyone',
    groups: () => [include(condition('state', 'is', ['CA'])), include()],
    expected: EVERYONE,
  },
  {
    name: 'tenure_months is derived for the date, so everyone has to be looked at',
    groups: () => [include(condition('tenure_months', 'gte', [24]))],
    expected: EVERYONE,
  },
  {
    name: 'group membership is derived, so everyone has to be looked at',
    groups: (scenario) => [include(condition('group', 'is', [scenario.groupId]))],
    expected: EVERYONE,
  },
  {
    name: 'manages_anyone is derived, so everyone has to be looked at',
    groups: () => [include(condition('manages_anyone', 'is', [true]))],
    expected: EVERYONE,
  },
  {
    name: 'an operator on a field with no column cannot be pushed into SQL',
    groups: () => [include(condition('country', 'gte', ['US']))],
    expected: EVERYONE,
  },
  {
    name: 'state is CA',
    groups: () => [include(condition('state', 'is', ['CA']))],
    expected: ['alice'],
  },
  {
    name: 'state is_not CA also keeps the person with no state',
    groups: () => [include(condition('state', 'is_not', ['CA']))],
    expected: ['bob', 'cleo', 'dmitri', 'erin'],
  },
  {
    name: 'country any_of [US, GB]',
    groups: () => [include(condition('country', 'any_of', ['US', 'GB']))],
    expected: ['alice', 'bob', 'cleo', 'erin'],
  },
  {
    name: 'country none_of [US]',
    groups: () => [include(condition('country', 'none_of', ['US']))],
    expected: ['dmitri', 'erin'],
  },
  {
    name: 'position_level gte 60',
    groups: () => [include(condition('position_level', 'gte', [60]))],
    expected: ['alice', 'cleo', 'dmitri'],
  },
  {
    name: 'position_level lt 60',
    groups: () => [include(condition('position_level', 'lt', [60]))],
    expected: ['bob', 'erin'],
  },
  {
    name: 'hire_date before 2024-01-01',
    groups: () => [include(condition('hire_date', 'before', ['2024-01-01']))],
    expected: ['alice', 'dmitri', 'erin'],
  },
  {
    name: 'hire_date on_or_after 2024-01-01',
    groups: () => [include(condition('hire_date', 'on_or_after', ['2024-01-01']))],
    expected: ['bob', 'cleo'],
  },
  {
    name: 'department_id is Engineering',
    groups: (scenario) => [
      include(condition('department_id', 'is', [scenario.departments.engineering])),
    ],
    expected: ['alice', 'erin'],
  },
  {
    name: 'two include groups are ORed',
    groups: () => [
      include(condition('state', 'is', ['CA'])),
      include(condition('country', 'is', ['DE'])),
    ],
    expected: ['alice', 'dmitri'],
  },
  {
    name: 'conditions inside one group are ANDed',
    groups: () => [
      include(condition('country', 'is', ['US']), condition('position_level', 'gte', [60])),
    ],
    expected: ['alice', 'cleo'],
  },
  {
    name: 'an exclude group takes nothing away from an everyone include group',
    groups: () => [include(), exclude(condition('state', 'is', ['CA']))],
    expected: EVERYONE,
  },
  {
    name: 'is with an empty value list matches nobody',
    groups: () => [include(condition('state', 'is', []))],
    expected: [],
  },
]

const buildScenario = async (fx: Fixtures): Promise<Scenario> => {
  const co = await fx.company()
  const departments: Record<DepartmentKey, string> = {
    engineering: await fx.department(co, 'Engineering'),
    sales: await fx.department(co, 'Sales'),
    people: await fx.department(co, 'People'),
    finance: await fx.department(co, 'Finance'),
  }
  const groupId = await fx.group(co, 'Figma beta')
  const ids = new Map<PersonKey, string>()

  for (const spec of PEOPLE) {
    const person = await fx.employee(co, {
      fullName: spec.key,
      versions: [
        {
          validFrom: spec.validFrom,
          country: spec.country,
          state: spec.state,
          departmentId: departments[spec.department],
          positionLevel: spec.positionLevel,
          employmentType: spec.employmentType,
          payType: spec.payType,
        },
      ],
    })
    ids.set(spec.key, person.id)
  }

  return {
    companyId: co.companyId,
    personId: (key) => {
      const id = ids.get(key)
      if (id === undefined) throw new Error(`prefilter test: no employee for "${key}"`)
      return id
    },
    departments,
    groupId,
  }
}

describe('versionPrefilter', () => {
  let handle: DbHandle
  let scenario: Scenario

  beforeAll(async () => {
    handle = await createTestDb()
    scenario = await buildScenario(createFixtures(handle.db))
  })

  afterAll(async () => {
    await handle.close()
  })

  it.each(CASES)('$name', async (prefilterCase) => {
    const filter = versionPrefilter(prefilterCase.groups(scenario))
    const ids = await listEmployeeIdsMatchingVersionFilter(
      handle.db,
      scenario.companyId,
      RANGE,
      filter,
    )

    expect(ids).toEqual(sortedIds(...prefilterCase.expected.map((key) => scenario.personId(key))))
  })
})
