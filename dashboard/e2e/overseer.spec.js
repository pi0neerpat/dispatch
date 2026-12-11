import { expect, test } from './fixture.js'

test.describe.configure({ timeout: 120_000 })
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } })

test('Overseer opens a workflow from the WebGL orb and restores focus on Escape', async ({ page, dispatch }) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(dispatch.url)
  await page.getByRole('link', { name: 'Overseer' }).click()
  const orb = page.getByRole('region', { name: 'Workflow orb' })
  const card = orb.getByRole('button', { name: 'Main window shell, Working' })
  await expect(orb.locator('canvas')).toBeVisible({ timeout: 30_000 })
  await expect(orb.getByRole('button')).toHaveCount(10, { timeout: 30_000 })
  await expect(card).toBeVisible()
  await card.click({ force: true }) // The card moves with the orb.
  const detail = page.getByRole('region', { name: 'Workflow detail' })
  await expect(detail).toBeVisible()
  await expect(detail.locator('[aria-current="step"]')).toHaveAttribute('aria-label', 'Verify')
  await expect(detail.getByRole('link', { name: 'Open pull request' })).toHaveAttribute('href', /\/pull\/85$/)
  await expect(detail).toHaveCSS('opacity', '1')
  const focused = orb.locator('.overseer-card[data-focused]')
  const canvas = await orb.locator('canvas').boundingBox()
  const expandedSize = Math.max(canvas.width, canvas.height) + 4
  await expect(focused).toHaveCSS('width', `${expandedSize}px`)
  await expect(focused).toHaveCSS('height', `${expandedSize}px`)
  await expect(focused.locator('span')).toHaveCSS('opacity', '0')
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(card).toBeFocused()
  await page.getByRole('link', { name: 'Staging' }).click()
  await expect(orb.locator('canvas')).toHaveCount(0)
  expect(errors).toEqual([])
})

test.describe('Overseer chat', () => {
  test('dictation stays editable until sent and replies appear in a collapsible conversation', async ({ page, dispatch }) => {
    const submitted = []
    await page.route('**/api/overseer/transcribe', async (route) => {
      expect(route.request().headers()['content-type']).toMatch(/^audio\//)
      expect(route.request().postDataBuffer().length).toBeGreaterThan(0)
      await route.fulfill({ json: { text: 'Check the build' } })
    })
    await page.route('**/api/overseer/chat', async (route) => {
      submitted.push(route.request().postDataJSON().message)
      await route.fulfill({ contentType: 'text/event-stream', body:
        'data: {"type":"activity","agentActive":true,"inspecting":[]}\n\ndata: {"type":"text","text":"All clear."}\n\ndata: {"type":"turn_done"}\n\n' })
    })
    await page.goto(dispatch.url + '/overseer')
    await page.getByRole('button', { name: 'Record audio' }).click()
    const stop = page.getByRole('button', { name: 'Stop recording' })
    await expect(stop).toBeVisible()
    await stop.click()
    const input = page.getByRole('textbox', { name: 'Message Overseer' })
    await expect(input).toHaveValue('Check the build')
    expect(submitted).toEqual([])
    await input.fill('Check the verification')
    await page.getByRole('button', { name: 'Send message' }).click()
    const log = page.getByRole('log', { name: 'Conversation' })
    await expect(log).toContainText('All clear.')
    expect(submitted).toEqual(['Check the verification'])
    await page.getByRole('button', { name: 'Hide conversation' }).click()
    await expect(log).toHaveCount(0)
    await page.getByRole('button', { name: 'Show conversation' }).click()
    await expect(log).toContainText('All clear.')
  })
})
