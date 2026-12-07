import { expect, type Page } from '@playwright/test'
import path from 'node:path'

// Shared steps for every spec. Screenshots land in e2e/screenshots/<name>-<width>.png.

const SCREENSHOTS = path.join(import.meta.dirname, 'screenshots')
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

export const signIn = async (page: Page, email: string, password = 'foresight-demo') => {
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/sign-in'))
}

export const snap = async (page: Page, name: string) => {
  await page.screenshot({ path: path.join(SCREENSHOTS, `${name}-1440.png`), fullPage: true })
}

type Offender = { tag: string; text: string; left: number; right: number }

/**
 * At 390x844: nothing scrolls sideways and every visible control sits inside the viewport.
 * Saves the full-page phone screenshot, then restores the desktop viewport.
 */
export const checkMobile = async (page: Page, name: string) => {
  await page.setViewportSize(PHONE)
  await page.waitForLoadState('networkidle')
  // Let layout settle after the resize (the sidebar switches to a sheet below md).
  await page.waitForTimeout(300)

  const widths = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }))
  expect(widths.scroll, `${name}: the page scrolls sideways`).toBeLessThanOrEqual(widths.inner)

  const offenders = await page.evaluate((viewportWidth: number) => {
    const found: Offender[] = []
    const controls = document.querySelectorAll<HTMLElement>(
      'button, a, input, select, [role=combobox]',
    )
    for (const element of controls) {
      const style = window.getComputedStyle(element)
      if (style.visibility === 'hidden' || style.display === 'none') continue
      const box = element.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      if (box.left < -0.5 || box.right > viewportWidth + 0.5) {
        found.push({
          tag: element.tagName.toLowerCase(),
          text: (element.innerText || element.getAttribute('aria-label') || '').slice(0, 40),
          left: Math.round(box.left),
          right: Math.round(box.right),
        })
      }
    }
    return found
  }, PHONE.width)
  expect(
    offenders,
    `${name}: controls outside 0..${PHONE.width}px: ${JSON.stringify(offenders)}`,
  ).toEqual([])

  await page.screenshot({ path: path.join(SCREENSHOTS, `${name}-390.png`), fullPage: true })
  await page.setViewportSize(DESKTOP)
}

/** The browser's own request context (it shares the page's cookies), for state behind the UI. */
export const apiAs = (page: Page) => page.request
