import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { apiAs, checkMobile, signIn, snap } from './helpers.ts'

// U4 / U5: HR edits a rule, sees live who it moves, confirms on "N people affected" and watches
// the update finish; a preview that went out of date is refused and shown fresh. Seed on
// 2026-12-06. Checked against POST /api/rules/preview first: excluding managers from
// "California semi-monthly" moves its salaried CA managers (Ana Garcia among them) from
// Semi-monthly to Bi-weekly; "Test weekly" for interns moves nobody (more specific rules win);
// a contractor rule from 2020-01-01 ties with "Contractor monthly".

// Each case fills a form, waits for previews and a recompute job.
test.slow()

// Never moved by this spec: later specs rely on them, or earlier specs changed them.
const KEEP = new Set([
  'Priya Sharma',
  'Sam Lee',
  'Lukas Weber',
  'Omar Haddad',
  'Nina Petrova',
  'Tom Rivera',
  'Ana Garcia',
  'Dana Kim',
  'Kenji Tanaka',
  'Hannah Schultz',
  'Jordan Rivers',
  'Maya Patel',
  'Zoe Adams',
])

type Json = Record<string, unknown>

const getJson = async (request: APIRequestContext, path: string): Promise<Json> => {
  const response = await request.get(path)
  expect(response.ok(), `${path}: ${response.status()}`).toBeTruthy()
  const body: unknown = await response.json()
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error(path)
  return Object.fromEntries(Object.entries(body))
}

const itemsOf = (body: Json): Json[] => {
  const items = body.items
  if (!Array.isArray(items)) throw new Error('no items')
  return items.filter(
    (item): item is Json => typeof item === 'object' && item !== null && !Array.isArray(item),
  )
}

const ruleByName = async (request: APIRequestContext, name: string) => {
  const page = await getJson(request, `/api/rules?query=${encodeURIComponent(name)}`)
  const rule = itemsOf(page).find((item) => item.name === name)
  if (!rule || typeof rule.id !== 'string') throw new Error(`no rule ${name}`)
  return rule.id
}

const versionCount = async (request: APIRequestContext, ruleId: string) =>
  itemsOf(await getJson(request, `/api/rules/${ruleId}/versions?includeSuperseded=true`)).length

const pickSelect = async (page: Page, scope: Locator, label: string, option: string) => {
  await scope.getByLabel(label, { exact: true }).click()
  // Enter on the focused option picks it, without waiting for the open animation to settle.
  await page.getByRole('option', { name: option, exact: true }).press('Enter')
  await expect(page.getByRole('listbox')).toHaveCount(0)
}

const openRule = async (page: Page, name: string) => {
  await page.goto('/rules')
  await page.getByRole('link', { name, exact: true }).first().click()
  await expect(page.getByLabel('Rule name')).toHaveValue(name)
}

const addException = async (page: Page, field: string, value: string) => {
  const except = page.getByRole('region', { name: 'Except', exact: true })
  await except.getByRole('button', { name: 'Exception', exact: true }).click()
  const group = except.getByRole('region', { name: /^Exception \d+$/ }).last()
  await pickSelect(page, group, 'Field', field)
  await pickSelect(page, group, 'Value', value)
}

const checkImpact = async (page: Page) => {
  const button = page.getByRole('button', { name: 'Check the impact' })
  await expect(button).toBeEnabled()
  await button.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('affected-count')).toBeVisible()
  return dialog
}

const affectedText = (count: number) => `${count} ${count === 1 ? 'person' : 'people'} affected`

test('U4: excluding managers from California semi-monthly moves Ana Garcia to Bi-weekly', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/rules')
  await expect(page.getByRole('heading', { level: 1, name: 'Rules' })).toBeVisible()
  const row = page.getByTestId('rule-row').filter({ hasText: 'California semi-monthly' })
  await expect(row).toContainText('Semi-monthly')
  await expect(row).toContainText('Live')
  await expect(row).toContainText('from 1 Jan 2020')
  // Each row's dates arrive on their own; wait for all of them before the picture.
  await expect(page.locator('[data-slot=skeleton]')).toHaveCount(0)
  await snap(page, 'rules')
  await checkMobile(page, 'rules')

  await openRule(page, 'California semi-monthly')
  await expect(page.getByTestId('rule-versions')).toContainText('Version 1 · live since')
  await addException(page, 'Role type', 'Manager')
  await expect(page.getByTestId('rule-versions')).toContainText('New version · draft')

  const preview = page.getByRole('region', { name: 'What this rule would do' })
  await expect(preview).toContainText('Match on 6 Dec 2026')
  const move = preview.getByTestId('change-group').filter({ hasText: 'Pay schedule' })
  await expect(move).toContainText('Semi-monthly')
  await expect(move).toContainText('Bi-weekly')
  await expect(move.getByRole('group', { name: /Ana Garcia/ })).toBeVisible()
  await expect(preview).toContainText('US bi-weekly')
  await expect(preview).toContainText('This rule wins')
  await snap(page, 'rule-editor')
  await checkMobile(page, 'rule-editor')

  const dialog = await checkImpact(page)
  // The number HR confirms is the API's: distinct people in the preview's changes.
  const changed = dialog.getByTestId('change-group').filter({ hasText: 'Pay schedule' })
  await expect(changed.getByRole('group', { name: /Ana Garcia/ })).toBeVisible()
  await expect(changed).toContainText('Semi-monthly')
  await expect(changed).toContainText('Bi-weekly')
  await expect(dialog.getByTestId('affected-count')).toContainText(/\d+ people affected/)
  await expect(dialog).toContainText('from 6 Dec 2026')
  await dialog.getByRole('button', { name: 'Show everyone' }).click()
  await expect(dialog.getByRole('link', { name: /Ana Garcia/ })).toBeVisible()
  await snap(page, 'rule-confirm')
  await checkMobile(page, 'rule-confirm')

  await dialog.getByRole('button', { name: 'Confirm' }).click()
  await expect(dialog.getByText('Done', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Back to rules' })).toBeVisible()
  await snap(page, 'rule-done')
  await checkMobile(page, 'rule-done')

  const request = apiAs(page)
  const ruleId = await ruleByName(request, 'California semi-monthly')
  const detail = await getJson(request, `/api/rules/${ruleId}`)
  expect(Number(detail.latestVersion)).toBeGreaterThan(1)

  const ana = itemsOf(await getJson(request, '/api/employees?query=Ana%20Garcia'))[0]
  expect(ana?.fullName).toBe('Ana Garcia')
  await page.goto(`/people/${String(ana?.id)}`)
  await expect(page.getByRole('listitem', { name: 'Pay schedule' })).toContainText('Bi-weekly')
})

test('U5: a preview that went out of date is refused, shown fresh, and saves on the second try', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  const request = apiAs(page)
  const ruleId = await ruleByName(request, 'Engineering tools')
  const before = await versionCount(request, ruleId)

  await openRule(page, 'Engineering tools')
  await addException(page, 'Work mode', 'Remote')
  const dialog = await checkImpact(page)
  const firstText = (await dialog.getByTestId('affected-count').innerText()).replace(/\s+/g, ' ')
  const firstCount = Number(firstText.split(' ')[0])

  // Behind the UI: someone the rule gives GitHub to starts working remotely today.
  const github = itemsOf(await getJson(request, '/api/policies?query=GitHub'))[0]
  const holders = itemsOf(
    await getJson(request, `/api/policies/${String(github?.id)}/assignments?limit=100`),
  )
  let movedId = ''
  for (const holder of holders) {
    if (KEEP.has(String(holder.fullName))) continue
    const person = await getJson(request, `/api/employees/${String(holder.employeeId)}`)
    const version = person.version
    if (typeof version !== 'object' || version === null || !('workMode' in version)) continue
    if (version.workMode === 'remote') continue
    movedId = String(holder.employeeId)
    break
  }
  expect(movedId, 'someone with GitHub who is not remote yet').not.toBe('')
  const change = { attributes: { workMode: 'remote' }, validFrom: '2026-12-06', mode: 'change' }
  const versionPreview = await request.post(`/api/employees/${movedId}/versions/preview`, {
    data: change,
  })
  expect(versionPreview.ok()).toBeTruthy()
  const previewBody: unknown = await versionPreview.json()
  const fingerprint =
    typeof previewBody === 'object' && previewBody !== null && 'fingerprint' in previewBody
      ? String(previewBody.fingerprint)
      : ''
  const written = await request.post(`/api/employees/${movedId}/versions`, {
    data: { ...change, fingerprint },
  })
  expect(written.status()).toBe(201)

  await dialog.getByRole('button', { name: 'Confirm' }).click()
  await expect(dialog.getByRole('alert')).toContainText(
    'This preview is out of date: something changed since you opened it.',
  )
  // The fresh numbers include the person who just went remote.
  await expect(dialog.getByTestId('affected-count')).toContainText(affectedText(firstCount + 1))
  expect(await versionCount(request, ruleId)).toBe(before)

  await dialog.getByRole('button', { name: 'Confirm' }).click()
  await expect(dialog.getByText('Done', { exact: true })).toBeVisible()
  expect(await versionCount(request, ruleId)).toBeGreaterThan(before)
})

test('a new rule "Test weekly" for interns is saved and listed as Live', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/rules')
  await page.getByRole('link', { name: 'New rule' }).click()
  await expect(page.getByText('Give the rule a name to see who it affects.')).toBeVisible()

  await page.getByLabel('Rule name').fill('Test weekly')
  await page.getByRole('button', { name: 'Add a policy' }).click()
  await page.getByRole('option', { name: 'Weekly', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('list', { name: 'Policies this rule gives' })).toContainText('Weekly')
  await expect(page.getByTestId('rule-categories')).toContainText('Pay schedule')

  const group = page.getByRole('region', { name: 'Group 1' })
  await pickSelect(page, group, 'Field', 'Employment type')
  await pickSelect(page, group, 'Value', 'Intern')
  await page.getByLabel('From').fill('2026-12-06')

  const preview = page.getByRole('region', { name: 'What this rule would do' })
  await expect(preview).toContainText('Match on 6 Dec 2026')
  const dialog = await checkImpact(page)
  await expect(dialog).toContainText('New rule')
  await dialog.getByRole('button', { name: 'Confirm' }).click()
  await expect(dialog.getByText('Done', { exact: true })).toBeVisible()
  await dialog.getByRole('link', { name: 'Back to rules' }).click()

  const row = page.getByTestId('rule-row').filter({ hasText: 'Test weekly' })
  await expect(row).toContainText('Live')
  await expect(row).toContainText('Weekly')
  await expect(row).toContainText('from 6 Dec 2026')

  // Saved once.
  const found = itemsOf(await getJson(apiAs(page), '/api/rules?query=Test%20weekly'))
  expect(found).toHaveLength(1)
})

test('a condition without a value keeps "Check the impact" disabled and says what is missing', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/rules/new')
  await page.getByLabel('Rule name').fill('Half done')
  await page.getByRole('button', { name: 'Add a policy' }).click()
  await page.getByRole('option', { name: 'Weekly', exact: true }).click()
  await page.keyboard.press('Escape')

  const group = page.getByRole('region', { name: 'Group 1' })
  await pickSelect(page, group, 'Field', 'Employment type')
  await expect(group.getByText('Pick a value.')).toBeVisible()
  await expect(group.getByLabel('Value', { exact: true })).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('button', { name: 'Check the impact' })).toBeDisabled()
  await expect(
    page.getByText('Add a policy and a condition to see who this rule affects.'),
  ).toBeVisible()

  // Two pay schedules at once is refused before anything is asked of the server.
  await pickSelect(page, group, 'Value', 'Intern')
  await expect(page.getByRole('button', { name: 'Check the impact' })).toBeEnabled()
  await page.getByRole('button', { name: 'Add a policy' }).click()
  await page.getByRole('option', { name: 'Monthly', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByText('A person can have only one Pay schedule policy.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Check the impact' })).toBeDisabled()
})

test('a tie with another rule asks for a priority and saves nothing', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/rules/new')
  await page.getByLabel('Rule name').fill('Tie test')
  await page.getByRole('button', { name: 'Add a policy' }).click()
  await page.getByRole('option', { name: 'Weekly', exact: true }).click()
  await page.keyboard.press('Escape')
  const group = page.getByRole('region', { name: 'Group 1' })
  await pickSelect(page, group, 'Field', 'Employment type')
  await pickSelect(page, group, 'Value', 'Contractor')
  await page.getByLabel('From').fill('2020-01-01')

  const preview = page.getByRole('region', { name: 'What this rule would do' })
  const overlap = preview.getByTestId('overlap').filter({ hasText: 'Contractor monthly' })
  await expect(overlap).toContainText('Tie: needs a priority')
  await expect(preview).toContainText('Rewrites assignments from 2020-01-01.')

  const dialog = await checkImpact(page)
  await dialog.getByRole('button', { name: 'Confirm' }).click()
  const alert = dialog.getByRole('alert')
  await expect(alert).toContainText(
    'This rule ties with another rule for some people and nothing decides between them.',
  )
  await expect(alert).toContainText('Contractor monthly')
  await dialog.getByRole('button', { name: 'Set a priority' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByLabel('Priority')).toBeFocused()

  const found = itemsOf(await getJson(apiAs(page), '/api/rules?query=Tie%20test'))
  expect(found).toHaveLength(0)
})
