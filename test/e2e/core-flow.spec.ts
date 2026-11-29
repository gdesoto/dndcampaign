import { expect, test } from '@nuxt/test-utils/playwright'
import type { Page } from '@playwright/test'

const seedEmail = process.env.SEED_USER_EMAIL ?? 'dm@example.com'
const seedPassword = process.env.SEED_USER_PASSWORD ?? 'password123'

const gotoWithRetry = async (page: Pick<Page, 'goto' | 'waitForTimeout'>, url: string) => {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' })
  } catch (error) {
    const message = String((error as Error)?.message || '')
    if (!message.includes('ERR_ABORTED')) throw error
    await page.waitForTimeout(300)
    await page.goto(url, { waitUntil: 'domcontentloaded' })
  }
}

test('login and navigate campaign, session, and transcript editor', async ({ page, goto }) => {
  await goto('/login', { waitUntil: 'hydration' })

  const emailInput = page.getByPlaceholder('you@example.com')
  const passwordInput = page.getByPlaceholder('••••••••')

  await emailInput.click()
  await emailInput.fill('')
  await emailInput.type(seedEmail)
  await expect(emailInput).toHaveValue(seedEmail)

  await passwordInput.click()
  await passwordInput.fill('')
  await passwordInput.type(seedPassword)
  await expect(passwordInput).toHaveValue(seedPassword)

  await page.getByRole('button', { name: 'Sign in' }).click()

  await expect(page).toHaveURL(/\/campaigns$/)
  await expect(page.getByRole('heading', { name: 'Campaigns' })).toBeVisible()

  await page.getByRole('link', { name: 'Characters' }).click()
  await expect(page).toHaveURL(/\/characters$/)
  await expect(page.getByRole('heading', { name: 'Player Character Roster' })).toBeVisible()

  await page.getByRole('link', { name: 'Campaigns', exact: true }).click()
  await expect(page).toHaveURL(/\/campaigns$/)

  await page.locator('a').filter({ hasText: 'The Ashen Vale' }).first().click()
  await expect(page).toHaveURL(/\/campaigns\/[^/]+$/)
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'breadcrumb' })).toContainText('The Ashen Vale')

  await page.getByRole('link', { name: 'Sessions' }).first().click()
  await expect(page).toHaveURL(/\/campaigns\/[^/]+\/sessions$/)
  await expect(page.getByRole('heading', { name: 'Session log' })).toBeVisible()

  const sessionHref = await page.locator('a[href*="/sessions/"]').evaluateAll((links) => {
    const hrefs = links
      .map((link) => link.getAttribute('href') || '')
      .filter((href) => /\/campaigns\/[^/]+\/sessions\/[^/]+$/.test(href))
    return hrefs[0] || ''
  })
  expect(sessionHref).toBeTruthy()

  await gotoWithRetry(page, sessionHref)
  await expect(page).toHaveURL(/\/campaigns\/[^/]+\/sessions\/[^/]+$/)
  await expect(page.getByRole('heading', { name: 'Session notes', exact: true })).toBeVisible()

  await goto(`${sessionHref}/recordings`, { waitUntil: 'hydration' })
  const autoTranscribe = page.getByRole('switch', { name: 'Transcribe automatically' })
  await expect(autoTranscribe).not.toBeChecked()
  await autoTranscribe.click()
  await expect(autoTranscribe).toBeChecked()
  const generateSummary = page.getByRole('checkbox', { name: 'Generate and apply summary' })
  const generateSuggestions = page.getByRole('checkbox', { name: 'Use summary suggestions' })
  const applyDetails = page.getByRole('checkbox', { name: 'Apply suggested session title and notes' })
  await expect(generateSummary).toBeChecked()
  await page.getByRole('radio', { name: 'Keep original labels' }).click()
  await expect(generateSummary).not.toBeChecked()
  await expect(generateSuggestions).toBeDisabled()
  await expect(applyDetails).toBeDisabled()
  await generateSummary.click()
  await expect(generateSuggestions).toBeEnabled()
  await generateSuggestions.click()
  await expect(applyDetails).toBeEnabled()
  await page.getByRole('button', { name: 'Transcription settings' }).click()
  const segmentedJson = page.getByRole('checkbox', { name: 'Segmented JSON' })
  await expect(segmentedJson).toBeChecked()
  await expect(segmentedJson).toBeDisabled()
  await page.getByRole('button', { name: 'Theme selector' }).click()
  await page.getByRole('menuitem', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.getByRole('button', { name: 'Theme selector' }).click()
  await page.getByRole('menuitem', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.setViewportSize({ width: 390, height: 844 })
  const automationGroup = page.getByRole('group', { name: 'Automation after upload' })
  await expect(automationGroup).toBeVisible()
  expect(await automationGroup.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await expect(segmentedJson).toBeVisible()
  await autoTranscribe.click()
  await expect(generateSummary).toBeHidden()
  await page.setViewportSize({ width: 1280, height: 720 })

  await gotoWithRetry(page, `${sessionHref}/transcription`)
  await expect(page).toHaveURL(/\/campaigns\/[^/]+\/sessions\/[^/]+\/transcription$/)
  await expect(page.getByRole('heading', { name: 'Transcript', exact: true })).toBeVisible()

  const openEditor = page.getByRole('link', { name: 'Open editor' })
  if (!(await openEditor.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Create transcript' }).click()
    await expect(openEditor).toBeVisible()
  }

  await openEditor.click()
  await expect(page).toHaveURL(/\/campaigns\/[^/]+\/documents\/[^/?#]+/)
  await expect(page.getByRole('heading', { name: 'Transcript editor' })).toBeVisible()
})
