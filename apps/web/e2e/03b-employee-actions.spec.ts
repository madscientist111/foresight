import { expect, test, type Page } from '@playwright/test'
import { apiAs, checkMobile, signIn, snap } from './helpers.ts'

// The employee page's write actions: change details, a stale preview, Set by HR / End HR setting,
// Removed by HR and offboarding. Seed on 2026-12-06, checked with curl first: Dana Kim (US/CA
// hourly) going salaried moves Pay schedule Weekly -> Semi-monthly and drops CA meal break from
// Trainings. People changed here: Dana Kim, Hannah Schultz, Maya Patel, Kenji Tanaka, Zoe Adams.

test.slow()

// The People list is covered by 03-people; here the person is found through the API and opened
// directly, so a slow list render cannot make these write tests flaky.
const openPerson = async (page: Page, name: string) => {
  const found = await apiAs(page).get(`/api/employees?query=${encodeURIComponent(name)}`)
  const body: unknown = await found.json()
  const items =
    typeof body === 'object' && body !== null && 'items' in body && Array.isArray(body.items)
      ? body.items
      : []
  const first: unknown = items[0]
  const id = typeof first === 'object' && first !== null && 'id' in first ? String(first.id) : ''
  expect(id, `${name} is in the seed`).not.toBe('')
  await page.goto(`/people/${id}`)
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await expect(page.getByTestId('category-row').first()).toBeVisible()
}

const categoryRow = (page: Page, name: string) =>
  page.getByTestId('category-row').filter({ has: page.getByText(name, { exact: true }) })

const pick = async (page: Page, label: string, option: string) => {
  await page.getByRole('dialog').getByLabel(label, { exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).press('Enter')
  await expect(page.getByRole('listbox')).toHaveCount(0)
}

const impactRow = (page: Page, category: string) =>
  page.getByRole('dialog').getByTestId('impact-row').filter({ hasText: category })

const employeeId = (page: Page) => new URL(page.url()).pathname.split('/').at(-1) ?? ''

const SAVED = 'Saved. Policies are up to date.'

test('change details: Dana goes salaried, the preview lists the changes, saving updates her page', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await openPerson(page, 'Dana Kim')
  await expect(categoryRow(page, 'Pay schedule').getByText('Weekly', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Change details' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('What happened?')).toBeVisible()
  // Nothing changed yet: nothing to check.
  await expect(dialog.getByRole('button', { name: 'Check the impact' })).toBeDisabled()
  await pick(page, 'Pay type', 'Salaried')
  await dialog.getByRole('button', { name: 'Check the impact' }).click()

  await expect(dialog.getByTestId('impact-count')).toContainText('2policy changes')
  const pay = impactRow(page, 'Pay schedule')
  await expect(pay.getByText('Weekly', { exact: true })).toBeVisible()
  await expect(pay.getByText('Semi-monthly', { exact: true })).toBeVisible()
  await expect(impactRow(page, 'Trainings').getByText('CA meal break')).toBeVisible()
  await snap(page, 'change-details-preview')
  await checkMobile(page, 'change-details-preview')

  // Repeat guard: while the save is on its way the button is disabled, so one click = one write.
  let writes = 0
  await page.route('**/api/employees/*/versions', async (route) => {
    if (route.request().method() === 'POST') {
      writes += 1
      await new Promise((resolve) => setTimeout(resolve, 800))
    }
    await route.continue()
  })
  const save = dialog.getByRole('button', { name: 'Save change' })
  await save.click()
  await expect(save).toBeDisabled()
  await save.click({ force: true, timeout: 1000 }).catch(() => undefined)

  await expect(page.getByText(SAVED)).toBeVisible()
  await expect(dialog).toBeHidden()
  expect(writes).toBe(1)
  await expect(
    categoryRow(page, 'Pay schedule').getByText('Semi-monthly', { exact: true }),
  ).toBeVisible()
})

test('stale preview: a change behind the UI shows "out of date", refreshes, saves nothing', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await openPerson(page, 'Hannah Schultz')
  const id = employeeId(page)
  const request = apiAs(page)
  const versionCount = async () => {
    const response = await request.get(`/api/employees/${id}/versions`)
    const body: unknown = await response.json()
    expect(response.ok()).toBe(true)
    return typeof body === 'object' && body !== null && 'items' in body && Array.isArray(body.items)
      ? body.items.length
      : -1
  }

  await page.getByRole('button', { name: 'Change details' }).click()
  const dialog = page.getByRole('dialog')
  await pick(page, 'Work mode', 'Hybrid')
  await dialog.getByRole('button', { name: 'Check the impact' }).click()
  await expect(dialog.getByTestId('impact-count')).toBeVisible()

  // Someone else changes Hannah's record from today, through the API.
  const behind = { mode: 'change', validFrom: '2026-12-06', attributes: { positionLevel: 45 } }
  const preview = await request.post(`/api/employees/${id}/versions/preview`, { data: behind })
  expect(preview.ok()).toBe(true)
  const previewed: unknown = await preview.json()
  const fingerprint =
    typeof previewed === 'object' && previewed !== null && 'fingerprint' in previewed
      ? previewed.fingerprint
      : null
  const write = await request.post(`/api/employees/${id}/versions`, {
    data: { ...behind, fingerprint },
  })
  expect(write.status()).toBe(201)
  const before = await versionCount()

  await dialog.getByRole('button', { name: 'Save change' }).click()
  await expect(dialog.getByText('This preview is out of date', { exact: false })).toBeVisible()
  // Still on the confirm step with a fresh preview HR can confirm again.
  await expect(dialog.getByTestId('impact-count')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Save change' })).toBeEnabled()
  expect(await versionCount()).toBe(before)
})

test('Set by HR: Maya gets Bi-weekly with a reason, then End HR setting returns her to Monthly', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await openPerson(page, 'Maya Patel')
  const pay = categoryRow(page, 'Pay schedule')
  await expect(pay.getByText('Monthly (default)', { exact: true })).toBeVisible()

  await pay.getByRole('button', { name: 'Set by HR: Pay schedule' }).click()
  const dialog = page.getByRole('dialog')
  await pick(page, 'Policy', 'Bi-weekly')
  // A setting cannot be ended on the day it starts, so this one starts a few days back.
  await dialog.getByLabel('From').fill('2026-12-01')
  await dialog.getByLabel('Reason').fill('Contract says bi-weekly')
  await snap(page, 'pin-dialog')
  await checkMobile(page, 'pin-dialog')
  await dialog.getByRole('button', { name: 'Save' }).click()

  await expect(page.getByText(SAVED)).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(pay.getByText('Bi-weekly', { exact: true })).toBeVisible()
  // The "Set by HR" button gives way to "End HR setting"; the text left is the reason chip.
  await expect(pay.getByRole('button', { name: 'Set by HR: Pay schedule' })).toHaveCount(0)
  await expect(pay.getByText('Set by HR', { exact: true })).toBeVisible()

  await pay.getByRole('button', { name: 'End HR setting: Pay schedule' }).click()
  await expect(dialog.getByText('Set by HR: Bi-weekly')).toBeVisible()
  await expect(dialog.getByLabel('Stop on')).toHaveValue('2026-12-06')
  await expect(dialog.getByText('From this day the rules decide again.')).toBeVisible()
  await dialog.getByRole('button', { name: 'End HR setting' }).click()

  await expect(dialog).toBeHidden()
  await expect(pay.getByText('Monthly (default)', { exact: true })).toBeVisible()
  // The reason chip is gone; the row offers "Set by HR" again instead of "End HR setting".
  await expect(pay.getByRole('button', { name: 'End HR setting: Pay schedule' })).toHaveCount(0)
  await expect(pay.getByRole('button', { name: 'Set by HR: Pay schedule' })).toBeVisible()
  await expect(pay.getByText('Bi-weekly', { exact: true })).toHaveCount(0)
})

test('Removed by HR: Kenji loses Slack from App access', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await openPerson(page, 'Kenji Tanaka')
  const apps = categoryRow(page, 'App access')
  await expect(apps.getByText('Slack', { exact: true })).toBeVisible()

  await apps.getByRole('button', { name: 'Set by HR: App access' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Remove this policy').click()
  await pick(page, 'Policy', 'Slack')
  await dialog.getByLabel('Reason').fill('Moved to Teams')
  await dialog.getByRole('button', { name: 'Save' }).click()

  await expect(page.getByText(SAVED)).toBeVisible()
  await expect(apps.getByText('Removed by HR: Slack')).toBeVisible()
  await expect(apps.getByText('Slack', { exact: true })).toHaveCount(0)
})

test('offboard: Zoe leaves on 6 Dec 2026 and is not employed the day after', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await openPerson(page, 'Zoe Adams')

  await page.getByRole('button', { name: 'Offboard' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Last day')).toHaveValue('2026-12-06')
  await dialog.getByRole('button', { name: 'Check the impact' }).click()
  await expect(dialog.getByTestId('impact-count')).toBeVisible()
  await expect(dialog.getByTestId('impact-row').first()).toBeVisible()
  await snap(page, 'offboard-preview')
  await checkMobile(page, 'offboard-preview')

  await dialog.getByRole('button', { name: 'Offboard' }).click()
  await expect(page.getByText(SAVED)).toBeVisible()
  await expect(dialog).toBeHidden()

  await page.goto(`/people/${employeeId(page)}?date=2026-12-07`)
  await expect(page.getByText('Not employed on 7 Dec 2026')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Offboard' })).toHaveCount(0)
})
