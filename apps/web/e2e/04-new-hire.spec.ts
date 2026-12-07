import { expect, test, type Page } from '@playwright/test'
import { apiAs, checkMobile, signIn, snap } from './helpers.ts'

// U3: HR fills in a new person, sees live which policies they will get and why, then adds them.
// Seed on 2026-12-06. Expectations checked against POST /api/employees/preview first: a full-time
// salaried CA engineer gets Semi-monthly (California semi-monthly), US holidays, Slack + GitHub,
// Security basics and the 15-day company default; in TX the pay schedule is Bi-weekly.

type Hire = { name: string; email: string; state: string }

const pick = async (page: Page, label: string, option: string) => {
  await page.getByLabel(label).click()
  // Enter on the focused option picks it, without waiting for the open animation to settle.
  await page.getByRole('option', { name: option, exact: true }).press('Enter')
  await expect(page.getByRole('listbox')).toHaveCount(0)
}

const fillHire = async (page: Page, hire: Hire) => {
  await page.getByLabel('Full name').fill(hire.name)
  await page.getByLabel('Work email').fill(hire.email)
  await page.getByLabel('Start date').fill('2026-12-06')
  await pick(page, 'Employment type', 'Full time')
  await pick(page, 'Pay type', 'Salaried')
  await pick(page, 'Department', 'Engineering')
  await pick(page, 'Role type', 'Individual contributor')
  await page.getByLabel('Level').fill('50')
  await pick(page, 'Work mode', 'Office')
  await pick(page, 'Country', 'United States')
  await page.getByLabel('State', { exact: true }).fill(hire.state)
}

// Each case fills a whole form and waits for a recompute job: give it more than the default minute.
test.slow()

const previewRow = (page: Page, category: string) =>
  page.getByTestId('hire-preview-row').filter({ hasText: category })

test('U3: the live list shows what Jordan Rivers will get, and adding them sets it up', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/people/new')
  await expect(page.getByRole('heading', { level: 1, name: 'New hire' })).toBeVisible()
  await expect(page.getByText('Fill in the details to see their policies.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add person' })).toBeDisabled()

  await fillHire(page, { name: 'Jordan Rivers', email: 'jordan.rivers@acme.test', state: 'CA' })

  const pay = previewRow(page, 'Pay schedule')
  await expect(pay).toContainText('Semi-monthly')
  await expect(pay).toContainText('California semi-monthly')
  await expect(previewRow(page, 'Holiday calendar')).toContainText('US holidays')
  const apps = previewRow(page, 'App access')
  await expect(apps).toContainText('Slack')
  await expect(apps).toContainText('GitHub')
  await expect(page.getByTestId('hire-preview-count')).toContainText('0 with no policy')
  await expect(page.getByText('From Sun 6 Dec 2026')).toBeVisible()

  const add = page.getByRole('button', { name: 'Add person' })
  await expect(add).toBeEnabled()
  await snap(page, 'new-hire-preview')
  await checkMobile(page, 'new-hire-preview')

  await add.click()
  const done = page.getByRole('region', { name: 'Jordan Rivers is added' })
  await expect(done).toBeVisible()
  await expect(done.getByText('Setting up their policies')).toBeVisible()
  await expect(done.getByText('Done', { exact: true })).toBeVisible()
  await expect(done.getByRole('link', { name: 'Open profile' })).toHaveAttribute(
    'href',
    /^\/people\/[0-9a-f-]{36}$/,
  )
  await snap(page, 'new-hire-done')
  await checkMobile(page, 'new-hire-done')

  // Exactly one Jordan exists, and People finds them.
  const found = await apiAs(page).get('/api/employees?query=Jordan%20Rivers')
  const body: unknown = await found.json()
  expect(body).toMatchObject({ items: [{ fullName: 'Jordan Rivers' }] })

  await page.goto('/people')
  await page.getByPlaceholder('Search name or email').fill('Jordan')
  await expect(page.getByText('Jordan Rivers').first()).toBeVisible()
})

test('changing State from CA to TX updates the live list', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/people/new')
  await fillHire(page, { name: 'Casey Moss', email: 'casey.moss@acme.test', state: 'CA' })
  const pay = previewRow(page, 'Pay schedule')
  await expect(pay).toContainText('Semi-monthly')

  await page.getByLabel('State', { exact: true }).fill('TX')
  await expect(pay).not.toContainText('Semi-monthly')
  await expect(pay).toContainText('Bi-weekly')
  await expect(page.getByRole('button', { name: 'Add person' })).toBeEnabled()
})

test('an email already in use is refused under Work email and nobody is added', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/people/new')
  await fillHire(page, { name: 'Priya Again', email: 'priya@acme.test', state: 'CA' })
  const add = page.getByRole('button', { name: 'Add person' })
  await expect(add).toBeEnabled()
  await add.click()

  const email = page.getByRole('group').filter({ has: page.getByLabel('Work email') })
  await expect(email.getByText('That name or email is already in use.')).toBeVisible()
  await expect(page.getByLabel('Work email')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('heading', { name: /is added$/ })).toHaveCount(0)

  const found = await apiAs(page).get('/api/employees?query=Priya%20Again')
  expect(await found.json()).toMatchObject({ items: [] })
})
