import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixture.js'

const { tasks } = JSON.parse(readFileSync(new URL('../server/fixtures/overseer-snapshot.json', import.meta.url), 'utf8'))

test.describe.configure({ timeout: 120_000 })
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } })

test('Overseer opens a workflow from the WebGL orb and restores focus on Escape', async ({ page, dispatch }) => {
  test.setTimeout(180_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  dispatch.setSnapshot(tasks)
  const errors = []
  const { repo_key, task_id } = tasks.find(({ name }) => name === 'Main window shell')
  const dir = join(dispatch.cwfStateRoot, 'workflows', repo_key, task_id)
  const now = Date.now()
  const at = (seconds) => new Date(now + seconds * 1000).toISOString()
  mkdirSync(dir, { recursive: true })
  mkdirSync(join(dispatch.root, 'plans'))
  const specPath = join(dispatch.root, 'plans', 'task.md')
  writeFileSync(specPath, '# Workflow spec\n')
  const task = {
    engine: 'v2', task_id, repo_key, state: 'paused', step: 'verify', pause_reason: 'needs_human',
    worktree: dispatch.root, timestamps: { created: at(-100) },
    github_origin: 'https://github.com/example/repo', spec: { path: specPath },
  }
  writeFileSync(join(dir, 'task.json'), JSON.stringify(task))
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
  dispatch.setTaskUsage(repo_key, task_id, 'verify-1', { usage: { total_tokens: 1234 }, total_cost_usd: 0.42 })
  const since = at(-5)
  const { writes } = dispatch.setInbox([{
    id: 'workflow:blocked', task_id, repo_key, lane: 'decide', condition: 'blocked', since,
    question: 'What should cwf do?', options: ['Inspect checks', 'Retry checks'],
  }, {
    id: 'workflow:review', task_id, repo_key, lane: 'decide', since,
    question: 'What should review cover?', options: ['Review the whole change', 'Defer review'],
  }])
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(dispatch.url)
  await page.getByRole('link', { name: 'Overseer' }).click()
  const orb = page.getByRole('region', { name: 'Workflow orb' })
  const card = orb.getByRole('button', { name: 'Main window shell, Working' })
  await expect(orb.locator('canvas')).toBeVisible({ timeout: 30_000 })
  await expect(orb.getByRole('button')).toHaveCount(10, { timeout: 30_000 })
  await expect(orb.locator('.overseer-card[data-ink="attention"]').first()).toHaveCSS('color', 'rgb(239, 68, 68)')
  await expect(orb.locator('.overseer-card[data-ink="approval"]').first()).toHaveCSS('color', 'rgb(181, 163, 207)')
  await expect(orb.locator('.overseer-card[data-ink="sre"]').first()).toHaveCSS('color', 'rgb(246, 148, 237)')
  await expect(card).toBeVisible()
  await card.press('Enter')
  const detail = page.getByRole('region', { name: 'Workflow detail' })
  await expect(detail).toBeVisible()
  await expect(page.getByRole('region', { name: 'Overseer chat' })).toBeVisible()
  const rendered = detail.getByTestId('task-detail-canvas').locator('canvas')
  await expect(rendered).toBeVisible()
  await expect(detail.locator('canvas')).toHaveCount(1)
  await expect(detail.getByTestId('task-usage')).toHaveText('1,234 tokens · $0.42 reported cost', { timeout: 30_000 })
  await expect(detail.getByRole('list', { name: 'Cumulative cost over time' })).toContainText('$0.42 · 1,234 tokens')
  await expect(detail.getByTestId('task-status')).toHaveText('Needs attention')
  await expect(detail.getByRole('list', { name: 'Actual phase sessions in order' })).toContainText('verify')
  await expect(detail.getByRole('link', { name: 'Open pull request' })).toHaveAttribute('href', /\/pull\/85$/)
  const spec = detail.getByRole('link', { name: 'Open spec' })
  await expect(spec).toHaveAttribute('href', /\/api\/overseer\/tasks\/.+\/spec$/)
  const specResponse = await page.request.get(dispatch.url + await spec.getAttribute('href'))
  expect(specResponse.ok()).toBe(true)
  expect(await specResponse.text()).toBe('# Workflow spec\n')
  const wallClock = detail.getByRole('button', { name: /^Wall clock:/ })
  await wallClock.press('Enter')
  await expect(wallClock).toHaveAttribute('aria-expanded', 'true')
  await wallClock.press('Escape')
  await expect(wallClock).toHaveAttribute('aria-expanded', 'false')
  await expect(detail.getByRole('heading', { name: 'Main window shell' })).toHaveCount(1)
  const summary = detail.getByRole('region', { name: 'Operator requests' })
  const disclosure = summary.getByRole('button', { name: 'What should cwf do?' })
  await disclosure.press('Enter')
  await expect(summary.getByText('Inspect checks · Retry checks')).toBeAttached()
  await disclosure.press('Enter')
  const response = detail.getByRole('region', { name: 'Operator response' })
  const choice = response.getByRole('button', { name: 'Inspect checks' })
  const input = response.getByRole('textbox', { name: 'Message' })
  const confirm = response.getByRole('button', { name: 'Confirm response' })
  await response.getByRole('button', { name: 'SRE request. Switch to Overseer' }).press('Enter')
  await expect(response.getByRole('button', { name: 'Defer review' })).toBeEnabled()
  await response.getByRole('button', { name: 'Overseer request. Switch to SRE' }).press('Enter')
  await expect(choice).toBeEnabled()
  await expect(confirm).toBeDisabled()
  await expect(response.getByRole('button', { name: 'Retry checks' })).toBeEnabled()
  const recent = detail.getByRole('region', { name: 'Events', exact: true })
  await recent.getByRole('button').press('Enter')
  await expect(recent.getByRole('list')).toContainText('Verification started')
  appendFileSync(join(dir, 'events.jsonl'), JSON.stringify({ type: 'session_note', at: at(0), summary: 'Verification updated' }) + '\n')
  await expect(recent.getByRole('list')).toContainText('Verification updated', { timeout: 30_000 })
  await recent.getByRole('button').press('Enter')
  const sre = detail.getByRole('region', { name: 'SRE', exact: true })
  await sre.getByRole('button').press('Enter')
  await expect(sre.getByRole('list')).toContainText('SRE passed')
  const overseer = detail.getByRole('region', { name: 'Overseer', exact: true })
  await overseer.getByRole('button').press('Enter')
  await expect(overseer.getByRole('list')).toContainText('Overseer reviewed task')
  await overseer.getByRole('button').press('Enter')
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
  await response.getByRole('button', { name: 'Open custom response' }).press('Enter')
  await expect(input).toBeFocused()
  await expect(input).toBeInViewport()
  expect(await detail.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  await input.fill('Test message')
  await choice.press('Enter')
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await expect(input).toHaveCount(0)
  expect(writes).toEqual([])
  await confirm.press('Enter')
  await expect(detail.getByRole('status')).toHaveText('Sent to cwf.', { timeout: 30_000 })
  expect(writes).toEqual([{ url: '/api/decide', body: { item_id: 'workflow:blocked', choice: 'Inspect checks' } }])
  const generated = 'sre_strike_limit: repeated verification failure'
  dispatch.setSnapshot(tasks.map((item) => item.task_id === task_id ? { ...item, needs: { level: 'alert', reason: generated } } : item))
  writeFileSync(join(dir, 'task.json'), JSON.stringify({ ...task, pause_reason: 'sre_strike_limit', escalation: { question: generated } }))
  dispatch.setInbox([])
  await expect(response.getByRole('button', { name: 'Resume workflow' })).toBeEnabled()
  await expect(summary).toHaveCount(0)
  await expect(response.getByText(/sre.strike.limit/i)).toHaveCount(0)
  dispatch.setSnapshot(tasks)
  writeFileSync(join(dir, 'task.json'), JSON.stringify({ engine: 'v2', repo_key, task_id, state: 'active', step: 'verify' }))
  await expect(detail.getByTestId('task-status')).toHaveText('Verifying')
  await expect(summary).toHaveCount(0, { timeout: 30_000 })
  await expect(response).toHaveCount(0)
  await page.setViewportSize(desktopViewport)
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(card).toBeFocused()
  await card.press('Enter')
  await expect(detail).toHaveCSS('opacity', '1')
  await rendered.click({ position: { x: 34, y: 34 } })
  await expect(detail).toHaveCount(0)
  await expect(card).toBeFocused()
  await page.getByRole('link', { name: 'Staging' }).click()
  await expect(orb.locator('canvas')).toHaveCount(0)
  expect(errors).toEqual([])
})

for (const hasAverages of [true, false]) {
  test(`Overseer workflow detail ${hasAverages ? 'draws' : 'omits'} timing average markers`, async ({ page, dispatch }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1280, height: 920 })
    await page.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype
      HTMLCanvasElement.prototype.getContext = function (type, options) {
        return type.includes('webgl') ? null : getContext.call(this, type, options)
      }
      const context = CanvasRenderingContext2D.prototype
      const { moveTo, lineTo, fillText } = context
      const starts = new WeakMap()
      window.timingMarkers = new Set()
      window.costSpans = new Set()
      window.detailText = new Set()
      const isDetail = (ctx) => ctx.canvas.closest('[data-testid="task-detail-canvas"]')
      context.moveTo = function (x, y) {
        starts.set(this, { x, y })
        return moveTo.call(this, x, y)
      }
      context.lineTo = function (x, y) {
        const start = starts.get(this)
        if (start && isDetail(this)) {
          const dash = this.getLineDash().join()
          if (start.x === x && this.strokeStyle === '#ffcc71' && dash === '4,4') window.timingMarkers.add(y)
          if (start.y === y && start.x < x && this.lineWidth === 2.5) window.costSpans.add(`${this.strokeStyle}:${dash}`)
        }
        return lineTo.call(this, x, y)
      }
      context.fillText = function (text, ...args) {
        if (isDetail(this)) window.detailText.add(text)
        return fillText.call(this, text, ...args)
      }
    })
    if (!hasAverages) await page.route('**/api/overseer/workflow-cost-average', async (route) => {
      const response = await route.fetch()
      const averages = await response.json()
      await route.fulfill({ response, json: { ...averages, averageWallSeconds: null, averageAgentSeconds: null } })
    })

    const task = { ...tasks.find(({ name }) => name === 'Main window shell'), name: '2026 12-11-website-downloads-spec' }
    const { repo_key, task_id } = task
    await page.route(`**/api/overseer/tasks/${repo_key}/${task_id}`, async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...await response.json(), inboxUnavailable: true,
        prompt: { question: 'Stale question', options: [], sender: 'sre' },
      } })
    })
    dispatch.setSnapshot([task])
    const now = Date.now()
    const at = (seconds) => new Date(now + seconds * 1000).toISOString()
    function writeWorkflow(id, state, created, updated, sessions) {
      const dir = join(dispatch.cwfStateRoot, 'workflows', repo_key, id)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'task.json'), JSON.stringify({
        engine: 'v2', task_id: id, repo_key, state, timestamps: { created: at(created), updated: at(updated) },
      }))
      const events = sessions.flatMap(({ phase, start, end, cost }, index) => {
        const session_id = `${phase}-${index}`
        dispatch.setTaskUsage(repo_key, id, session_id, { at: at(end), total_cost_usd: cost })
        return [
          { type: 'session_start', phase, session_id, at: at(start) },
          { type: 'session_end', phase, session_id, at: at(end) },
        ]
      })
      writeFileSync(join(dir, 'events.jsonl'), events.map(JSON.stringify).join('\n') + '\n')
    }
    writeWorkflow(task_id, 'paused', -7200, 0, [
      { phase: 'build', start: -7000, end: -6300, cost: 3 },
      { phase: 'verify', start: -2100, end: -700, cost: 7 },
    ])
    writeWorkflow('finished-baseline', 'done', -12000, -600, [
      { phase: 'build', start: -11600, end: -7700, cost: 6 },
    ])

    await page.goto(dispatch.url)
    await page.getByRole('link', { name: 'Overseer' }).click()
    const card = page.getByRole('button', { name: 'website downloads spec, Working' })
    await expect(card).toHaveText('website downloads spec')
    await card.press('Enter')
    const detail = page.getByRole('region', { name: 'Workflow detail' })
    await expect(detail.getByRole('heading', { name: 'website downloads spec' })).toBeAttached()
    await expect(detail.getByText('Average workflow cost $8.00.')).toBeAttached()
    await expect(detail.getByText(hasAverages
      ? 'Average wall clock 3h 10min. Average agent time 1h 5min.'
      : 'Average wall clock Unknown. Average agent time Unknown.')).toBeAttached()
    const canvas = detail.getByTestId('task-detail-canvas').locator('canvas')
    await expect(canvas).toBeVisible()
    await expect.poll(() => page.evaluate(() => [...window.costSpans])).toEqual(expect.arrayContaining([
      '#8f9fa5:1,5', '#3ddc84:', '#e9edf2:',
    ]))
    await expect(detail.getByRole('region', { name: 'Operator requests' })).toHaveCount(0)
    await expect(detail.getByRole('region', { name: 'Operator response' })).toHaveCount(0)
    expect(await page.evaluate(() => [...window.detailText].join(' '))).not.toMatch(/Needs attention|No pending request|cwf Inbox is unavailable|Stale question/)
    if (hasAverages) {
      await expect.poll(() => page.evaluate(() => window.timingMarkers.size)).toBeGreaterThanOrEqual(2)
      await detail.screenshot({ path: testInfo.outputPath('workflow-detail.png') })
    } else {
      expect(await page.evaluate(() => window.timingMarkers.size)).toBe(0)
    }
  })
}

test('Overseer and Organism fill the main area and handle snapshot edge cases', async ({ page, dispatch }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.startsWith('webgl') ? null : getContext.call(this, type, ...args)
    }
  })
  let snapshot = { tasks: [] }
  await page.route('**/api/overseer/snapshot', (route) => snapshot
    ? route.fulfill({ json: snapshot })
    : route.fulfill({ status: 503, json: { error: 'cwf snapshot unavailable' } }))
  await page.goto(dispatch.url + '/overseer')
  const main = page.getByRole('main')
  await expect(main).toHaveCSS('padding', '0px')
  await expect(page.getByText('No cwf workflows found')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('region', { name: 'Workflow orb' })).toHaveCSS('border-top-width', '0px')
  snapshot = null
  await expect(page.getByRole('alert')).toHaveText('cwf unavailable. Retrying…', { timeout: 30_000 })
  snapshot = { tasks: Array.from({ length: 26 }, (_, index) => ({
    ...tasks[0], key: `task-${index}`, task_id: `task-${index}`, name: `Workflow ${index}`,
    state: index === 25 ? 'active' : 'done', step: index === 25 ? 'verify' : null, needs: { level: 'none' },
  })) }
  await expect(page.getByText('Showing 24 of 26 workflows')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.overseer-card')).toHaveCount(24)
  await expect(page.locator('.overseer-card').first()).toHaveText('Workflow 25')
  await page.route('http://127.0.0.1:8777/**', (route) => route.abort())
  await page.goto(dispatch.url + '/organism')
  await expect(main).toHaveCSS('padding', '0px')
  await expect(page.locator('iframe[title="Organism"]')).toHaveCSS('border-top-width', '0px')
  await page.goto(dispatch.url + '/overview')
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
