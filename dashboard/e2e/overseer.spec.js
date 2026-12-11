import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixture.js'

const { tasks } = JSON.parse(readFileSync(new URL('../server/fixtures/overseer-snapshot.json', import.meta.url), 'utf8'))

test.describe.configure({ timeout: 120_000 })
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } })

test('Overseer opens a workflow from the WebGL orb and restores focus on Escape', async ({ page, dispatch }) => {
  dispatch.setSnapshot(tasks)
  const errors = []
  const { repo_key, task_id } = tasks.find(({ name }) => name === 'Main window shell')
  const dir = join(dispatch.cwfStateRoot, 'workflows', repo_key, task_id)
  const now = Date.now()
  const at = (seconds) => new Date(now + seconds * 1000).toISOString()
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'task.json'), JSON.stringify({
    engine: 'v2', task_id, repo_key, state: 'paused', step: 'verify', pause_reason: 'needs_human',
    worktree: dispatch.root, timestamps: { created: at(-100) },
    github_origin: 'https://github.com/example/repo', spec: { path: join(dispatch.root, 'plans', 'task.md'), revision: 'a'.repeat(40) },
  }))
  writeFileSync(join(dir, 'events.jsonl'), [
    { type: 'session_start', at: at(-81), phase: 'verify', session_id: 'verify-1', summary: 'Verification started' },
    { type: 'session_end', at: at(-21), phase: 'verify', session_id: 'verify-1' },
    { type: 'sre_outcome', at: at(-20), status: 'fixed', summary: 'SRE passed' },
  ].map(JSON.stringify).join('\n') + '\n')
  const incidentDir = join(dispatch.cwfStateRoot, 'overseer')
  mkdirSync(incidentDir)
  writeFileSync(join(incidentDir, 'runs.jsonl'), JSON.stringify({
    task_dir: dir, started_at: at(-10), outcome: 'Overseer reviewed task',
  }) + '\n')
  const since = at(-5)
  const { writes } = dispatch.setInbox([{
    id: 'workflow:blocked', task_id, repo_key, lane: 'decide', since,
    question: 'What should cwf do?', options: ['Inspect checks', 'Retry checks'],
  }])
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
  await page.route(`**/api/overseer/tasks/${repo_key}/${task_id}`, async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    body.telemetry.usage = { tokens: 1234, costUsd: 0.42, costEstimated: true }
    await route.fulfill({ response, json: body })
  })
  await expect(detail.locator('.cockpit-cost')).toContainText('1,234 tokens · $0.42 estimated cost')
  const requestPanel = detail.locator('.cockpit-request')
  const statusRow = detail.locator('.cockpit-status-row')
  await expect(requestPanel).toBeVisible()
  await expect(detail.locator('.cockpit-live-status')).toContainText('Needs attention')
  await expect.poll(async () => (await requestPanel.boundingBox()).y).toBeLessThan((await statusRow.boundingBox()).y)
  const signalPanel = statusRow.getByRole('group', { name: 'Model and services' })
  const linkPanel = statusRow.getByRole('group', { name: 'Workflow links' })
  await expect.poll(async () => Math.abs((await signalPanel.boundingBox()).y - (await linkPanel.boundingBox()).y)).toBeLessThan(2)
  await expect(detail.locator('.overseer-task-timeline canvas')).toBeVisible()
  await expect(detail.locator('.overseer-task-timeline')).toContainText(/Wall clock \d+:[0-5]\d/)
  await expect(detail.getByRole('list', { name: 'Actual phase sessions in order' })).toContainText('verify')
  await expect(detail.getByRole('link', { name: 'Open pull request' })).toHaveAttribute('href', /\/pull\/85$/)
  await expect(detail.getByRole('link', { name: 'Open spec' })).toHaveAttribute('href', /\/plans\/task\.md$/)
  await expect(detail.locator('.cockpit-live-status canvas')).toBeVisible()
  const wallClock = detail.getByRole('button', { name: /^Wall clock:/ })
  await wallClock.press('Enter')
  await expect(wallClock).toHaveAttribute('aria-expanded', 'true')
  await wallClock.press('Escape')
  await expect(wallClock).toHaveAttribute('aria-expanded', 'false')
  await expect(detail).toBeVisible()
  await expect(detail.getByRole('heading', { name: 'Main window shell' })).toBeVisible()
  const history = detail.locator('.cockpit-columns')
  const response = detail.getByRole('region', { name: 'Operator response' })
  const choice = response.getByRole('button', { name: 'Inspect checks' })
  const input = response.getByRole('textbox', { name: 'Message' })
  await expect(choice).toBeVisible()
  await expect(response.getByRole('button', { name: 'Retry checks' })).toBeVisible()
  await expect(detail.locator('.overseer-cockpit > :last-child')).toHaveAttribute('aria-label', 'Operator response')
  await expect.poll(async () => Math.floor((await response.boundingBox()).y - (await history.boundingBox()).y)).toBeGreaterThan(0)
  await expect.poll(async () => Math.floor((await input.boundingBox()).y - (await choice.boundingBox()).y)).toBeGreaterThan(0)
  const recent = history.locator('details').filter({ hasText: 'Recent events' })
  await recent.locator('summary').click()
  await expect(recent.getByText('Verification started')).toBeVisible()
  appendFileSync(join(dir, 'events.jsonl'), JSON.stringify({ type: 'session_note', at: at(0), summary: 'Verification updated' }) + '\n')
  await expect(recent.getByText('Verification updated')).toBeVisible()
  await recent.locator('summary').click()
  const sre = history.locator('details').filter({ hasText: 'SRE history' })
  await sre.locator('summary').click()
  await expect(sre.getByText(/SRE passed/)).toBeVisible()
  await sre.locator('summary').click()
  const overseer = history.locator('details').filter({ hasText: 'Overseer history' })
  await overseer.locator('summary').click()
  await expect(overseer.getByText('Overseer reviewed task')).toBeVisible()
  await overseer.locator('summary').click()
  await expect(detail).toHaveCSS('opacity', '1')
  const focused = orb.locator('.overseer-card[data-focused]')
  const canvas = await orb.locator('.overseer-canvas canvas').boundingBox()
  const expandedSize = Math.max(canvas.width, canvas.height) + 4
  await expect(focused).toHaveCSS('width', `${expandedSize}px`)
  await expect(focused).toHaveCSS('height', `${expandedSize}px`)
  await expect(focused.locator('span')).toHaveCSS('opacity', '0')
  expect(writes).toEqual([])
  const desktopViewport = page.viewportSize()
  await page.setViewportSize({ width: 360, height: 700 })
  await input.scrollIntoViewIfNeeded()
  await expect(input).toBeInViewport()
  expect(await detail.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  page.once('dialog', (dialog) => dialog.accept())
  await choice.click()
  await expect(detail.getByRole('status')).toHaveText('Sent to cwf.')
  expect(writes).toEqual([{ url: '/api/decide', body: { item_id: 'workflow:blocked', choice: 'Inspect checks' } }])
  writeFileSync(join(dir, 'task.json'), JSON.stringify({ engine: 'v2', repo_key, task_id, state: 'active', step: 'verify' }))
  await expect(response.getByRole('img', { name: 'No pending request' }).locator('canvas')).toBeVisible()
  await expect(detail.locator('.cockpit-live-status')).toHaveText('Verifying')
  await expect(response.getByText('No pending request')).toHaveCount(0)
  await page.setViewportSize(desktopViewport)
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
