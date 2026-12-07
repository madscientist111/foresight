import { expect, test } from '@playwright/test'
import { checkMobile, signIn, snap } from './helpers.ts'

// Task 06: an employee sees their own policies on any date, grouped by category, each with the
// reason in plain words. Priya and Sam are never changed by another spec.

const category = (page: import('@playwright/test').Page, name: string) =>
  page.getByRole('region', { name })

test('Priya sees her pay schedule today and on a past date', async ({ page }) => {
  await signIn(page, 'priya@acme.test')
  await expect(page).toHaveURL(/\/me$/)
  await expect(page.getByRole('heading', { level: 1, name: 'My policies' })).toBeVisible()
  await expect(page.getByText('Priya Sharma · Acme Inc')).toBeVisible()

  const pay = category(page, 'Pay schedule')
  await expect(pay.getByText('Semi-monthly', { exact: true })).toBeVisible()
  await expect(pay.getByText('California semi-monthly', { exact: true })).toBeVisible()
  await expect(pay.getByText('From the California semi-monthly rule.')).toBeVisible()
  await expect(
    category(page, 'Vacation').getByText('From the Two-year vacation rule.'),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Back to today' })).toHaveCount(0)
  // No raw ids on the page.
  await expect(page.locator('body')).not.toContainText(/[0-9a-f]{8}-[0-9a-f]{4}-/)
  await snap(page, 'me-priya')
  await checkMobile(page, 'me-priya')

  // As of a past date: the URL carries it, the date reads in plain words, she still has a schedule.
  await page.getByLabel('As of').fill('2024-01-15')
  await expect(page).toHaveURL(/\/me\?date=2024-01-15$/)
  await expect(page.getByText('Mon 15 Jan 2024')).toBeVisible()
  await expect(
    category(page, 'Pay schedule').getByText('Semi-monthly', { exact: true }),
  ).toBeVisible()
  await expect(page.getByText(/Forecast/)).toHaveCount(0)
  // Before two years at the company she was on the vacation default.
  await expect(category(page, 'Vacation').getByText('The company default.')).toBeVisible()
  await snap(page, 'me-priya-past')
  await checkMobile(page, 'me-priya-past')

  // Back to today drops the date from the URL.
  await page.getByRole('button', { name: 'Back to today' }).click()
  await expect(page).toHaveURL(/\/me$/)
  await expect(page.getByText('Sun 6 Dec 2026')).toBeVisible()
})

test('a future date is a forecast; a date before hire says not employed', async ({ page }) => {
  await signIn(page, 'priya@acme.test')
  await page.goto('/me?date=2027-06-01')
  await expect(page.getByText(/^Forecast/)).toBeVisible()
  await expect(
    category(page, 'Pay schedule').getByText('Semi-monthly', { exact: true }),
  ).toBeVisible()

  await page.goto('/me?date=2010-06-01')
  await expect(page.getByText('You are not employed on 1 Jun 2010')).toBeVisible()
})

test('Sam sees every app with its own reason and the one HR removed', async ({ page }) => {
  await signIn(page, 'sam@acme.test')
  await expect(page.getByText('Sam Lee · Acme Inc')).toBeVisible()
  const apps = category(page, 'App access')
  await expect(apps.getByText('Slack', { exact: true })).toBeVisible()
  await expect(apps.getByText('Salesforce', { exact: true })).toBeVisible()
  await expect(apps.getByText('From the Everyone basics rule.')).toBeVisible()
  await expect(apps.getByText('From the Sales tools rule.')).toBeVisible()
  await expect(apps.getByText(/^Removed by HR/)).toBeVisible()
  await snap(page, 'me-sam')
  await checkMobile(page, 'me-sam')
})

// GET /me/policies does not return the name of a policy HR removed (it is not in `policies`), and
// employees cannot read /policies, so the chip reads "Removed by HR: A policy". Needs the API to
// name blocked policies in the employee view.
test.fail('Sam sees the removed app by name: "Removed by HR: Figma"', async ({ page }) => {
  await signIn(page, 'sam@acme.test')
  await expect(category(page, 'App access').getByText('Removed by HR: Figma')).toBeVisible({
    timeout: 5000,
  })
})

test('HR without an employee record sees why My policies is empty', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/me')
  await expect(page.getByText("Your login isn't linked to an employee record")).toBeVisible()
  await expect(page.getByLabel('As of')).toHaveCount(0)
  await snap(page, 'me-no-record')
})
