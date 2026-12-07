import { expect, test, type Page } from '@playwright/test'
import { checkMobile, signIn, snap } from './helpers.ts'

// U2: HR finds a person, reads their policies on any date and opens "Why?". Read only: the
// people used here (Priya Sharma, Sam Lee, Lukas Weber, Nina Petrova, Tom Rivera) are never
// changed by any spec.

const openPerson = async (page: Page, search: string, name: string) => {
  await page.goto('/people')
  await page.getByRole('searchbox', { name: 'Search people' }).fill(search)
  await expect(page).toHaveURL(new RegExp(`query=${search}`))
  await page.getByTestId('person-row').getByRole('link', { name }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

const categoryRow = (page: Page, name: string) =>
  page.getByTestId('category-row').filter({ has: page.getByText(name, { exact: true }) })

test('U2: HR finds Priya, reads her pay schedule and opens Why?', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/people')
  await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible()
  await expect(page.getByTestId('person-row').first()).toBeVisible()
  await snap(page, 'people')
  await checkMobile(page, 'people')

  await openPerson(page, 'Priya', 'Priya Sharma')
  const pay = categoryRow(page, 'Pay schedule')
  await expect(pay.getByText('Semi-monthly', { exact: true })).toBeVisible()
  await expect(pay.getByText('California semi-monthly')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Record history' })).toBeVisible()
  // The record history names the move in words.
  await expect(page.getByLabel('Record history').getByText('Sales', { exact: true })).toBeVisible()
  // Policy changes read from the stored ranges: a real old -> new, and the first range "Started with".
  const changes = page.getByRole('list', { name: 'Policy changes' }).getByRole('listitem')
  const vacationMove = changes.filter({ hasText: '1 Mar 2025' }).filter({ hasText: 'Vacation' })
  await expect(vacationMove.getByText('15 days', { exact: true })).toBeVisible()
  await expect(vacationMove.getByText('20 days', { exact: true })).toBeVisible()
  await expect(vacationMove.getByText('No policy')).toHaveCount(0)
  const vacationStart = changes.filter({ hasText: '1 Mar 2023' }).filter({ hasText: 'Vacation' })
  await expect(vacationStart.getByText('Started with')).toBeVisible()
  await snap(page, 'employee-priya')
  await checkMobile(page, 'employee-priya')

  await pay.getByRole('button', { name: /Why\?/ }).click()
  await expect(page).toHaveURL(/[?&]why=/)
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByText('Priya Sharma · Pay schedule')).toBeVisible()
  const step = drawer.getByRole('listitem').filter({ hasText: 'More specific rule' }).first()
  await expect(step.getByText('Decided here')).toBeVisible()
  const winner = step.locator('div').filter({ hasText: 'Wins' }).last()
  await expect(winner.getByText('California semi-monthly')).toBeVisible()
  await expect(step.getByText('US bi-weekly')).toBeVisible()
  await expect(drawer.getByRole('region', { name: 'History' })).toBeVisible()
  await snap(page, 'why-pay-schedule')
  await checkMobile(page, 'why-pay-schedule')

  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(page).not.toHaveURL(/why=/)
})

test('U2: as of a past date the header and policies follow the record on that day', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await openPerson(page, 'Priya', 'Priya Sharma')
  await expect(page.locator('header').getByText('Engineering', { exact: true })).toBeVisible()

  await page.getByLabel('As of').fill('2024-01-15')
  await expect(page).toHaveURL(/date=2024-01-15/)
  await expect(page.locator('header').getByText('Sales', { exact: true })).toBeVisible()
  await expect(categoryRow(page, 'App access').getByText('Salesforce')).toBeVisible()
  await expect(categoryRow(page, 'Vacation').getByText('15 days (default)')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back to today' })).toBeVisible()

  await page.getByRole('link', { name: 'Back to today' }).click()
  await expect(page).not.toHaveURL(/date=/)
  await expect(page.locator('header').getByText('Engineering', { exact: true })).toBeVisible()

  // A future date is a forecast from today's records.
  await page.getByLabel('As of').fill('2027-01-10')
  await expect(page.getByText(/^Forecast/)).toBeVisible()
  await expect(categoryRow(page, 'Pay schedule')).toBeVisible()
})

test('People filters narrow the list, keep the URL and show status chips', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/people')
  const rows = page.getByTestId('person-row')
  await expect(rows.filter({ hasText: 'Sam Lee' })).toBeVisible()
  await expect(
    rows.filter({ hasText: 'Nina Petrova' }).getByText('Starts 5 Jan 2027'),
  ).toBeVisible()
  await expect(
    rows.filter({ hasText: 'Tom Rivera' }).getByText('Left', { exact: true }),
  ).toBeVisible()

  await page.getByRole('combobox', { name: 'Department' }).click()
  await page.getByRole('option', { name: 'Engineering' }).click()
  await expect(page).toHaveURL(/departmentId=/)
  await expect(rows.filter({ hasText: 'Priya Sharma' })).toBeVisible()
  await expect(rows.filter({ hasText: 'Sam Lee' })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Department' })).toHaveText(/Engineering/)
  await expect(rows.filter({ hasText: 'Sam Lee' })).toHaveCount(0)

  await page.getByRole('searchbox', { name: 'Search people' }).fill('nobody-by-this-name')
  await expect(page.getByText('No one matches')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).last().click()
  await expect(page).not.toHaveURL(/departmentId=|query=/)
  await expect(rows.filter({ hasText: 'Sam Lee' })).toBeVisible()
})

test('Lukas has no holiday calendar and Why? says so', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await openPerson(page, 'Lukas', 'Lukas Weber')
  const holiday = categoryRow(page, 'Holiday calendar')
  await expect(holiday.getByText('No policy')).toBeVisible()

  await holiday.getByRole('button', { name: /Why\?/ }).click()
  const drawer = page.getByRole('dialog')
  const step = drawer.getByRole('listitem').filter({ hasText: 'No rule matches and the category' })
  await expect(step.getByText('No policy', { exact: true }).first()).toBeVisible()
})

test('Nina, hired for January, is not employed today', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await openPerson(page, 'Nina', 'Nina Petrova')
  await expect(page.getByText('Not employed on 6 Dec 2026')).toBeVisible()
  await expect(page.getByText('Starts 5 Jan 2027').first()).toBeVisible()
})
