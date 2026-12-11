import { readFileSync } from 'node:fs'
import { expect, test } from './fixture.js'

const { tasks } = JSON.parse(readFileSync(new URL('../server/fixtures/overseer-snapshot.json', import.meta.url), 'utf8'))

test.describe.configure({ timeout: 120_000 })
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } })

test('Overseer opens a workflow from the WebGL orb and restores focus on Escape', async ({ page, dispatch }) => {
  dispatch.setSnapshot(tasks)
  const errors = []
  const sent = []
  await page.route('**/api/overseer/tasks/**', async (route) => route.fulfill({ json: {
    events: [{ type: 'session_start', at: new Date().toISOString(), summary: 'Verification started' }],
    sreHistory: [{ type: 'sre', at: new Date().toISOString(), summary: 'SRE passed' }],
    overseerHistory: [{ type: 'Overseer run', at: new Date().toISOString(), summary: 'Overseer reviewed task' }],
    actions: ['reply'],
    prompt: { question: 'What should cwf do?', options: ['Inspect checks'], since: '2026-12-10T11:00:00Z' },
  } }))
  await page.route('**/api/overseer/tasks/**/actions', async (route) => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({ json: { result: 'decided' } })
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(dispatch.url)
  await page.getByRole('link', { name: 'Overseer' }).click()
  const orb = page.getByRole('region', { name: 'Workflow orb' })
  const card = orb.getByRole('button', { name: 'Main window shell, Working' })
  await expect(orb.locator('canvas')).toBeVisible({ timeout: 30_000 })
  await expect(orb.getByRole('button')).toHaveCount(10, { timeout: 30_000 })
  await expect(orb.locator('.overseer-card[data-ink="attention"]').first()).toHaveCSS('color', 'rgb(239, 68, 68)')
  await expect(card).toBeVisible()
  await card.click({ force: true }) // The card moves with the orb.
  const detail = page.getByRole('region', { name: 'Workflow detail' })
  await expect(detail).toBeVisible()
  await expect(detail.locator('[aria-current="step"]')).toHaveAttribute('aria-label', 'Verify')
  await expect(detail.getByRole('link', { name: 'Open pull request' })).toHaveAttribute('href', /\/pull\/85$/)
  await expect(detail.getByRole('heading', { name: 'Main window shell' })).toBeVisible()
  await expect(detail).toContainText('Verification started')
  await expect(detail).toContainText('SRE passed')
  await expect(detail).toContainText('Overseer reviewed task')
  await expect(detail).toHaveCSS('opacity', '1')
  const focused = orb.locator('.overseer-card[data-focused]')
  const canvas = await orb.locator('canvas').boundingBox()
  const expandedSize = Math.max(canvas.width, canvas.height) + 4
  await expect(focused).toHaveCSS('width', `${expandedSize}px`)
  await expect(focused).toHaveCSS('height', `${expandedSize}px`)
  await expect(focused.locator('span')).toHaveCSS('opacity', '0')
  expect(sent).toEqual([])
  page.once('dialog', (dialog) => dialog.accept())
  await detail.getByRole('button', { name: 'Inspect checks' }).click()
  await expect(detail.getByRole('status')).toHaveText('Sent to cwf.')
  expect(sent).toEqual([{ action: 'reply', choice: 'Inspect checks', since: '2026-12-10T11:00:00Z' }])
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(card).toBeFocused()
  await page.getByRole('link', { name: 'Staging' }).click()
  await expect(orb.locator('canvas')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Overseer and Organism fill the main area and handle snapshot edge cases', async ({ page, dispatch }) => {
  await page.goto(dispatch.url + '/overseer')
  const main = page.getByRole('main')
  await expect(main).toHaveCSS('padding', '0px')
  await expect(page.getByText('No cwf workflows found')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Workflow orb' })).toHaveCSS('border-top-width', '0px')
  let snapshotUnavailable = true
  await page.route('**/api/overseer/snapshot', (route) => snapshotUnavailable
    ? route.fulfill({ status: 503, json: { error: 'cwf snapshot unavailable' } }) : route.continue())
  await expect(page.getByRole('alert')).toHaveText('cwf unavailable. Retrying…')
  snapshotUnavailable = false
  dispatch.setSnapshot(Array.from({ length: 26 }, (_, index) => ({
    ...tasks[0], key: `task-${index}`, task_id: `task-${index}`, name: `Workflow ${index}`,
    state: index === 25 ? 'active' : 'done', step: index === 25 ? 'verify' : null, needs: { level: 'none' },
  })))
  await expect(page.getByText('Showing 24 of 26 workflows')).toBeVisible()
  await expect(page.locator('.overseer-card')).toHaveCount(24)
  await expect(page.locator('.overseer-card').first()).toHaveText('Workflow 25')
  await page.getByRole('link', { name: 'Organism' }).click()
  await expect(main).toHaveCSS('padding', '0px')
  await expect(page.locator('iframe[title="Organism"]')).toHaveCSS('border-top-width', '0px')
  await page.getByRole('link', { name: 'Overview' }).click()
  await expect(main).not.toHaveCSS('padding', '0px')
})

test.describe('Overseer chat', () => {
  test('dictation stays editable until sent and replies appear in a collapsible conversation', async ({ page, dispatch }) => {
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type.startsWith('webgl') ? null : getContext.call(this, type, ...args)
      }
    })
    const submitted = []
    await page.route('**/api/overseer/transcribe', async (route) => {
      expect(route.request().headers()['content-type']).toMatch(/^audio\//)
      expect(route.request().postDataBuffer().length).toBeGreaterThan(0)
      await route.fulfill({ json: { text: 'Check the build' } })
    })
    await page.route('**/api/overseer/chat', async (route) => {
      const { message, agent } = route.request().postDataJSON()
      submitted.push({ message, agent })
      await route.fulfill({ contentType: 'text/event-stream', body:
        'data: {"type":"activity","agentActive":true,"inspecting":[]}\n\ndata: {"type":"text","text":"All clear."}\n\ndata: {"type":"turn_done"}\n\n' })
    })
    await page.goto(dispatch.url + '/overseer')
    const agent = page.getByRole('group', { name: 'Overseer agent' })
    const claude = agent.getByRole('button', { name: 'Claude' })
    const codex = agent.getByRole('button', { name: 'Codex' })
    await expect(claude).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
    const claudeImage = claude.locator('img')
    await expect(claudeImage).toBeVisible()
    await expect.poll(() => claudeImage.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0)
    await codex.focus()
    await codex.press('Enter')
    await expect(codex).toHaveAttribute('aria-pressed', 'true')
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
    await expect(log.getByRole('img', { name: 'Codex' })).toBeVisible()
    expect(submitted).toEqual([{ message: 'Check the verification', agent: 'codex' }])
    await page.getByRole('button', { name: 'Hide conversation' }).click()
    await expect(log).toHaveCount(0)
    await page.getByRole('button', { name: 'Show conversation' }).click()
    await expect(log).toContainText('All clear.')
    await claude.click()
    await input.fill('Check the review')
    await page.getByRole('button', { name: 'Send message' }).click()
    await expect(log.getByRole('img', { name: 'Claude' })).toBeVisible()
    expect(submitted.at(-1)).toEqual({ message: 'Check the review', agent: 'claude' })
  })
})
