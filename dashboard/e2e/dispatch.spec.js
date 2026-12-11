import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { fake } from '../server/test-fixture.mjs'
import { test, expect } from './fixture.js'

async function capture(page, idea) {
  const field = page.getByRole('textbox', { name: 'Capture an idea' })
  await field.fill(idea)
  await field.press('Enter')
  const card = page.getByRole('article', { name: idea, exact: true })
  await expect(card).toBeVisible()
  return card
}

async function sendToCwf(page, card) {
  const title = await card.getAttribute('aria-label')
  await card.getByRole('button', { name: 'Dispatch', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Repository').selectOption('fixture')
  await dialog.getByRole('button', { name: 'Dispatch now' }).click()
  await expect(page.getByRole('region', { name: 'Dispatched' }).getByRole('article', { name: title })).toBeVisible()
}

test('AS3: the navigation and routes follow the tab registry', async ({ page, dispatch }) => {
  await page.goto(`${dispatch.url}/staging`)
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(nav.getByRole('link')).toHaveText(['Overview', 'Staging', 'Inbox', 'SRE', 'System', 'System map', 'Overseer', 'Organism'])
  await expect(page.getByRole('region', { name: 'Staging board' })).toBeVisible()
  await nav.getByRole('link', { name: 'System map' }).click()
  const map = page.getByRole('img', { name: 'cwf system map' })
  await expect(map.locator('rect').first()).toHaveCSS('rx', '20px')
  await map.evaluate((svg) => svg.style.setProperty('--map-radius-pill', '18px'))
  await expect(map.locator('rect').first()).toHaveCSS('rx', '18px')
  await nav.getByRole('link', { name: 'Organism' }).click()
  await expect(page.getByRole('heading', { name: 'Organism' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open organism' })).toHaveAttribute('href', 'http://127.0.0.1:8777/')
  await expect(page.locator('iframe[title="Organism"]')).toHaveAttribute('src', 'http://127.0.0.1:8777/')

  // Add one entry to the real registry through Vite, without changing checkout files.
  const vite = await createServer({
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': dispatch.url } },
    plugins: [{ name: 'fixture-tab', transform(code, id) {
      if (id.endsWith('/src/tabs.js')) return code + '\nTABS.push({ ...TABS[2], id: "fixture", label: "Fixture tab" });'
    } }],
  })
  try {
    await vite.listen()
    await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}/fixture`)
    await expect(nav.getByRole('link')).toHaveText(['Overview', 'Staging', 'Inbox', 'SRE', 'System', 'System map', 'Overseer', 'Organism', 'Fixture tab'])
    await expect(nav.getByRole('link', { name: 'Fixture tab' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name: 'cwf inbox' })).toBeVisible()
  } finally { await vite.close() }
})

test('AS5: an Übersicht fixture receives refreshed output and can run an action', async ({ page, dispatch }) => {
  const widget = join(dispatch.widgetDir, 'alerts.widget')
  const count = join(widget, 'count')
  const actionLog = join(widget, 'action.log')
  const collect = join(widget, 'collect')
  const action = join(widget, 'action.py')
  mkdirSync(widget)
  fake(collect, `const file = ${JSON.stringify(count)};
    const count = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) + 1 : 1;
    fs.writeFileSync(file, String(count)); process.stdout.write(String(count));
    if (count >= 3) { console.error('Collection failed'); process.exitCode = 1; }`)
  writeFileSync(action, `import sys\nif sys.argv[1] == 'fail': sys.exit('Action failed')\nwith open(${JSON.stringify(actionLog)}, 'w') as f: f.write(sys.argv[1])\nprint('Action ran')\n`)
  writeFileSync(join(widget, 'index.jsx'), `
    import { React, css, run } from 'uebersicht'
    export const command = ${JSON.stringify(`"${collect}"`)}
    export const refreshFrequency = 2200
    export const initialState = { output: 'waiting', action: '' }
    export const updateState = (event, state) => event.type === 'UB/COMMAND_RAN'
      ? { ...state, output: event.output.trim() + (event.error ? ' (error)' : '') }
      : { ...state, action: event.output.trim() }
    const act = (dispatch, arg) => run(${JSON.stringify(`/usr/bin/python3 -I "${action}" `)} + arg)
      .then((output) => dispatch({ type: 'action', output }),
        (error) => dispatch({ type: 'action', output: error.message }))
    export const render = (state, dispatch) => <div className={css\`position: fixed; left: 20px;\`}>
      <p>Collection {state.output}</p><p>{state.action}</p>
      <button onClick={() => act(dispatch, 'clicked')}>Clear alert</button>
      <button onClick={() => act(dispatch, 'fail')}>Fail action</button>
    </div>
  `)
  await page.goto(`${dispatch.url}/overview`)
  const status = page.getByRole('region', { name: 'Status', exact: true })
  await expect(status.getByText('Collection 1')).toBeVisible()
  await expect(status.getByText('Collection 2')).toBeVisible()
  await status.getByRole('button', { name: 'Clear alert' }).click()
  await expect(status.getByText('Action ran')).toBeVisible()
  expect(readFileSync(actionLog, 'utf8')).toBe('clicked')
  await status.getByRole('button', { name: 'Fail action' }).click()
  await expect(status.getByText('Action failed')).toBeVisible()
  await expect(status.getByRole('status')).toHaveText('Collection failed')
  await expect(status.getByText(/^Collection \d+ \(error\)$/)).toBeVisible()
})

test('AS7: the system map falls back and also renders values from cwf defaults', async ({ page, dispatch }) => {
  await page.goto(`${dispatch.url}/system-map`)
  await expect(page.getByText('defaults unavailable')).toBeVisible()
  await expect(page.getByText('verify gpt-6.1-terra (cwf)', { exact: true })).toBeVisible()
  fake(dispatch.cwfBin, `console.log(JSON.stringify({ verify_model: 'fixture-verify' }));`)
  await page.reload()
  await expect(page.getByText('verify fixture-verify (cwf)', { exact: true })).toBeVisible()
  await expect(page.getByText('defaults unavailable')).toHaveCount(0)
})

test('AS9: capture on Enter and autosave edits', async ({ page, dispatch }) => {
  await page.goto(`${dispatch.url}/staging`)
  const ideas = page.getByRole('region', { name: 'Ideas', exact: true })
  await capture(page, 'Ship the dashboard')
  const card = ideas.getByRole('article')
  const saved = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().includes('/api/drafts/'))
  await card.getByRole('textbox', { name: 'Idea', exact: true }).fill('Ship the improved dashboard')
  expect((await saved).ok()).toBe(true)
  await page.reload()
  await expect(card.getByRole('textbox', { name: 'Idea', exact: true })).toHaveValue('Ship the improved dashboard')
})

test('AS12: select text, request changes, and revisit the earlier spec', async ({ page, dispatch }) => {
  await page.goto(`${dispatch.url}/staging`)
  const card = await capture(page, 'Review launch draft')
  const slug = await card.getAttribute('data-draft')
  await card.getByLabel('Mode').selectOption('spec-first')
  await card.getByLabel('Repository').selectOption('fixture')
  await card.getByRole('button', { name: 'Draft spec', exact: true }).click()
  const drafting = page.getByRole('region', { name: 'Spec draft', exact: true })
  const review = page.getByRole('region', { name: 'Review', exact: true })
  await expect(drafting.getByRole('article')).toBeVisible()
  await review.getByRole('button', { name: 'Review spec' }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('heading', { name: 'First Draft' })).toBeVisible()
  const width = (await drawer.boundingBox()).width / page.viewportSize().width
  expect(width).toBeCloseTo(0.7, 1)
  const paragraph = drawer.getByText('Keep the launch plan in scope.', { exact: true })
  const line = await paragraph.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const { left, right, top, height } = range.getBoundingClientRect()
    return { left, right, middle: top + height / 2 }
  })
  await page.mouse.move(line.left, line.middle)
  await page.mouse.down()
  await page.mouse.move(line.right, line.middle, { steps: 12 })
  await page.mouse.up()
  await drawer.getByRole('textbox', { name: 'Comment', exact: true }).fill('Add the rollout steps.')
  await drawer.getByRole('button', { name: 'Add comment' }).click()
  await drawer.getByRole('textbox', { name: 'Review note' }).fill('Point to the rollout checklist.')
  await drawer.getByRole('button', { name: 'Request changes' }).click()
  await expect(drafting.getByRole('article')).toBeVisible()
  await review.getByRole('button', { name: 'Review spec' }).click()
  await expect(drawer.getByRole('heading', { name: 'Revised Draft' })).toBeVisible()
  await drawer.getByLabel('Version').selectOption({ label: 'v1' })
  await expect(drawer.getByRole('heading', { name: 'First Draft' })).toBeVisible()
  const messages = readFileSync(join(dispatch.stagingDir, slug, 'chat.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  expect(messages.at(-1).parts).toEqual(expect.arrayContaining([
    { type: 'quote', text: 'Keep the launch plan in scope.' },
    { type: 'text', text: expect.stringContaining('Add the rollout steps.') },
  ]))
})

test('AS13 and AS16: dependencies and dispatched status follow the collector task key', async ({ page, dispatch }) => {
  await page.goto(`${dispatch.url}/staging`)
  const parent = await capture(page, 'Foundation work')
  const dependent = await capture(page, 'Followup work')
  await dependent.getByText('Dependencies', { exact: true }).click()
  const needs = dependent.getByRole('checkbox', { name: 'Foundation work' })
  await needs.click()
  await expect(needs).toBeChecked()
  await expect(dependent.getByText('needs Foundation work (not started)')).toBeVisible()
  await expect(dependent).toHaveAttribute('data-dimmed', '')
  const slug = await parent.getAttribute('data-draft')
  await sendToCwf(page, parent)
  const card = page.getByRole('region', { name: 'Dispatched' }).getByRole('article', { name: 'Foundation work' })
  dispatch.setSnapshot([{ key: `fixture__repo/dispatch-${slug}`, state: 'implementing', pr: 42 }])
  await expect(card.getByText('implementing', { exact: true })).toBeVisible()
  await expect(card.getByText('PR #42', { exact: true })).toBeVisible()
  dispatch.setSnapshot([], [{ key: `fixture__repo/dispatch-${slug}`, state: 'done', pr: 42 }])
  await expect(card.getByText('done', { exact: true })).toBeVisible()
  await expect(card.getByText('PR #42', { exact: true })).toBeVisible()
  await expect(dependent).not.toHaveAttribute('data-dimmed', '')
  await expect(dependent.getByText('needs Foundation work')).toHaveCount(0)
})

test('Read-only Task Drawer opens from Workflows row without hijacking buttons', async ({ page, dispatch }) => {
  const taskDir = join(dispatch.cwfStateRoot, 'workflows', 'owner__repo', 'v2-demo')
  mkdirSync(join(taskDir, 'results'), { recursive: true })
  writeFileSync(join(taskDir, 'task.json'), JSON.stringify({
    engine: 'v2', task_id: 'v2-demo', repo: 'owner/repo', repo_key: 'owner__repo',
    branch: 'feat/demo', pr: 94, head_sha: '1d9b4e813bed', state: 'terminal', outcome: 'merged',
    bounces_since_human: 1, sre_strikes: 0, review: { kw: { status: 'approve' } },
    timestamps: { created: '2026-12-05T10:00:00Z' },
  }))
  writeFileSync(join(taskDir, 'events.jsonl'), [
    JSON.stringify({ type: 'v2_state', to: 'active', step: 'build', at: '2026-12-05T10:00:01Z' }),
    JSON.stringify({ type: 'v2_state', to: 'terminal', outcome: 'merged', at: '2026-12-05T10:20:00Z' }),
  ].join('\n') + '\n')
  writeFileSync(join(taskDir, 'results', 'r1.json'), JSON.stringify({
    step: 'verify', status: 'PASS', summary: 'All unit and GUI checks green.', worktree_clean: true, at: '2026-12-05T10:15:00Z',
  }))
  writeFileSync(join(taskDir, 'review-package-1d9b4e8.md'), '# Package\nReady for Patrick.\n')
  const widget = join(dispatch.widgetDir, 'cfw.widget')
  mkdirSync(widget)
  writeFileSync(join(widget, 'index.jsx'), `
    import { React } from 'uebersicht'
    export const render = () => <div data-task-key="owner__repo/v2-demo">
      <span>v2-demo feature</span>
      <button onClick={() => {}}>#94</button>
    </div>
  `)
  await page.goto(`${dispatch.url}/overview`)
  const workflows = page.getByRole('region', { name: 'Workflows', exact: true })
  await workflows.getByRole('button', { name: '#94' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await workflows.getByText('v2-demo feature').click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('heading', { name: 'v2-demo' })).toBeVisible()
  await expect(drawer.getByText('All unit and GUI checks green.')).toBeVisible()
  await expect(drawer.getByText('Ready for Patrick.')).toBeVisible()
  await expect(drawer.getByText('No Gear 2 SRE wakes or self-surgery attempts for this task.')).toBeVisible()
})

test('Read-only System tab renders Layer 0 kernel, Gear 2 SRE, and telemetry/config sections', async ({ page, dispatch }) => {
  const workflows = join(dispatch.cwfStateRoot, 'workflows')
  const nowIso = new Date().toISOString()
  mkdirSync(join(workflows, 'kernel'), { recursive: true })
  writeFileSync(join(workflows, 'kernel', 'events.jsonl'), JSON.stringify({
    type: 'deploy_promoted', sha: 'eb5023e4bf91', forgejo_mirror: 'remote: error: empty object', at: nowIso,
  }) + '\n')
  writeFileSync(join(workflows, 'runbook.md'), '- Check gui.lock before relaunching GUI tests.\n')
  writeFileSync(join(workflows, 'weekly-retro.txt'), 'Weekly CWF retro\nUsage limit affected 4 tasks.\n')
  fake(dispatch.cwfBin, `
    const args = process.argv.slice(2);
    if (args[0] === 'health') console.log(JSON.stringify({
      ok: true, current_sha: 'eb5023e4bf91', lkg_sha: 'eb5023e4bf91',
      daemons: { 'com.clauffice.cwf-watch': { ok: true, restarts: 2, detail: 'ok' } },
      supervisor: { last_tick_ms: 2, active_count: 1 }, disk: { free_gib: 21.4, low_disk: false },
      incidents: { open: 0, parked: 0 },
    }));
    else if (args[0] === 'repo') console.log(JSON.stringify({ _default: { codex_homes: ['/Users/admin/.codex-bravo'] } }));
    else if (args[0] === 'telemetry') console.log(JSON.stringify([{ type: 'disk_reclaimed', task_id: 'demo-t', bytes_freed: 10485760, at: ${JSON.stringify(nowIso)} }]));
    else if (args[0] === 'stepins') console.log('step-ins since 2026-11-20\\n  usage_limit 4\\n  total 4\\n');
    else if (args[0] === 'defaults' && args.includes('--repo-dir')) console.log(JSON.stringify({ kind: 'node', evidence_mode: 'cli', harness: { build: 'codex', verify: 'claude', review: 'codex' }, suites: ['test'] }));
    else if (args[0] === 'defaults') console.log(JSON.stringify({ verify_model: 'gpt-6.1-terra' }));
    else if (args[0] === 'drift') console.log('fixture: clean');
    else process.exit(1);
  `)
  await page.goto(`${dispatch.url}/system`)
  await expect(page.getByRole('heading', { name: 'Layer 0 Kernel, Releases & Daemons' })).toBeVisible()
  await expect(page.getByText('Forgejo mirror reported errors')).toBeVisible()
  await expect(page.getByText('cwf-watch')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Gear 2 Frontier SRE & Self-Surgery' })).toBeVisible()
  await expect(page.getByText('Check gui.lock before relaunching GUI tests.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Telemetry, Retros, Repo Config & Logs' })).toBeVisible()
  await expect(page.getByText('Usage limit affected 4 tasks.')).toBeVisible()
  await expect(page.getByText('disk_reclaimed')).toBeVisible()
  await expect(page.getByText('fixture: clean')).toBeVisible()
})

test('SRE tab shows reverse-chrono updates, folds archived workflows in an accordion, filters, and opens Task Drawer', async ({ page, dispatch }) => {
  const workflows = join(dispatch.cwfStateRoot, 'workflows')
  const w4Dir = join(workflows, 'owner__repo', 'ui-polish-w4')
  const w6Dir = join(workflows, 'owner__repo', 'ui-polish-w6')
  const archivedDir = join(workflows, 'owner__repo', 'ui-polish-w3')
  mkdirSync(join(w4Dir, 'results'), { recursive: true })
  mkdirSync(join(w6Dir, 'results'), { recursive: true })
  mkdirSync(join(archivedDir, 'results'), { recursive: true })

  writeFileSync(join(w4Dir, 'task.json'), JSON.stringify({
    engine: 'v2', task_id: 'ui-polish-w4', repo: 'owner/repo', state: 'paused', step: 'build',
    pause_reason: 'sre_timeout', sre_strikes: 2,
    sre_anomaly: { reason: 'gui_lock_timeout', detail: 'lock busy 600s', resume_step: 'build' },
    escalation: { question: 'sre_timeout: sre_gate reached its wall-clock limit.' },
    timestamps: { updated: '2026-12-08T06:19:10Z' },
  }))
  writeFileSync(join(w4Dir, 'events.jsonl'), [
    JSON.stringify({ type: 'v2_anomaly', reason: 'gui_lock_timeout', detail: 'lock busy 600s', resume_step: 'build', at: '2026-12-08T05:47:56Z' }),
    JSON.stringify({ type: 'session_start', phase: 'sre', harness: 'claude', model: 'opus', session_id: 's-w4-1', at: '2026-12-08T06:03:53Z' }),
    JSON.stringify({ type: 'session_end', phase: 'sre', session_id: 's-w4-1', at: '2026-12-08T06:10:39Z' }),
    JSON.stringify({ type: 'session_start', phase: 'sre_gate', harness: 'claude', model: 'opus', session_id: 's-w4-gate', at: '2026-12-08T06:12:52Z' }),
    JSON.stringify({ type: 'session_end', phase: 'sre_gate', session_id: 's-w4-gate', at: '2026-12-08T06:19:10Z' }),
    JSON.stringify({ type: 'sre_outcome', status: 'sre_timeout', summary: 'sre_gate reached its wall-clock limit.', at: '2026-12-08T06:19:10Z' }),
  ].join('\n') + '\n')
  writeFileSync(join(w4Dir, 'results', 's-w4-1.json'), JSON.stringify({
    step: 'sre', session_id: 's-w4-1', status: 'SELF_FIX', summary: 'Fixed gui_lock signal forwarding.', at: '2026-12-08T06:10:30Z',
  }))

  writeFileSync(join(w6Dir, 'task.json'), JSON.stringify({
    engine: 'v2', task_id: 'ui-polish-w6', repo: 'owner/repo', pr: 103, state: 'active', step: 'verify', sre_strikes: 1,
    timestamps: { updated: '2026-12-08T06:17:17Z' },
  }))
  writeFileSync(join(w6Dir, 'events.jsonl'), [
    JSON.stringify({ type: 'v2_anomaly', reason: 'low_disk', detail: '4.7 GiB free', resume_step: 'build', at: '2026-12-08T05:48:06Z' }),
    JSON.stringify({ type: 'session_start', phase: 'sre', harness: 'claude', model: 'opus', session_id: 's-w6-1', at: '2026-12-08T05:48:51Z' }),
    JSON.stringify({ type: 'session_end', phase: 'sre', session_id: 's-w6-1', at: '2026-12-08T05:51:32Z' }),
    JSON.stringify({ type: 'sre_outcome', status: 'RECOVERED', summary: 'Reclaimed 13 GiB of terminal cargo targets.', at: '2026-12-08T05:51:32Z' }),
  ].join('\n') + '\n')
  writeFileSync(join(w6Dir, 'results', 's-w6-1.json'), JSON.stringify({
    step: 'sre', session_id: 's-w6-1', status: 'RECOVERED', summary: 'Reclaimed 13 GiB of terminal cargo targets.', at: '2026-12-08T05:51:30Z',
  }))

  writeFileSync(join(archivedDir, 'task.json'), JSON.stringify({
    engine: 'v2', task_id: 'ui-polish-w3', repo: 'owner/repo', pr: 99, state: 'terminal', outcome: 'merged', sre_strikes: 1,
    timestamps: { updated: '2026-12-06T10:11:00Z' },
  }))
  writeFileSync(join(archivedDir, 'events.jsonl'), [
    JSON.stringify({ type: 'v2_anomaly', reason: 'account_limit', detail: 'Codex usage limit', resume_step: 'build', at: '2026-12-06T09:00:00Z' }),
    JSON.stringify({ type: 'session_start', phase: 'sre', harness: 'claude', model: 'opus', session_id: 's-w3-1', at: '2026-12-06T09:01:00Z' }),
    JSON.stringify({ type: 'session_end', phase: 'sre', session_id: 's-w3-1', at: '2026-12-06T09:02:10Z' }),
    JSON.stringify({ type: 'sre_outcome', status: 'RECOVERED', summary: 'Switched Codex profile.', at: '2026-12-06T09:02:10Z' }),
  ].join('\n') + '\n')
  writeFileSync(dispatch.clearedFile, JSON.stringify({ keys: ['owner__repo/ui-polish-w3'] }))

  // Overview hosts widgets only (neither System map nor SRE activity)
  await page.goto(`${dispatch.url}/overview`)
  await expect(page.getByRole('img', { name: 'cwf system map' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'SRE activity' })).toHaveCount(0)

  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'SRE', exact: true }).click()
  const header = page.getByRole('region', { name: 'SRE activity', exact: true })
  await expect(header).toBeVisible()
  const list = page.getByRole('region', { name: 'Workflows with SRE activity', exact: true })
  await expect(list.getByText('Fixed gui_lock signal forwarding.')).toBeVisible()
  await expect(list.getByText('Reclaimed 13 GiB of terminal cargo targets.')).toBeVisible()

  // Reverse chronological order within ui-polish-w4: newer sre_timeout appears before older SELF_FIX
  const w4Items = list.getByRole('article', { name: 'ui-polish-w4' }).locator('ol > li')
  await expect(w4Items).toHaveCount(2)
  await expect(w4Items.nth(0)).toContainText('sre_timeout')
  await expect(w4Items.nth(1)).toContainText('SELF_FIX')

  // Archived workflow is folded in collapsed accordion below active ones
  await expect(list.getByRole('article', { name: 'ui-polish-w3' })).toHaveCount(0)
  const archivedToggle = list.getByRole('button', { name: /Archived workflows/ })
  await expect(archivedToggle).toHaveAttribute('aria-expanded', 'false')
  await archivedToggle.click()
  await expect(archivedToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(list.getByRole('article', { name: 'ui-polish-w3' })).toBeVisible()
  await archivedToggle.click()
  await expect(list.getByRole('article', { name: 'ui-polish-w3' })).toHaveCount(0)

  // Filter by issue chip
  await header.getByRole('button', { name: /low_disk/ }).click()
  await expect(list.getByRole('article', { name: 'ui-polish-w6' })).toBeVisible()
  await expect(list.getByRole('article', { name: 'ui-polish-w4' })).toHaveCount(0)
  await header.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(list.getByRole('article', { name: 'ui-polish-w4' })).toBeVisible()

  // Click workflow to open Task Drawer
  await list.getByRole('button', { name: /ui-polish-w4/ }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('heading', { name: 'ui-polish-w4' })).toBeVisible()
  await expect(drawer.getByText('Fixed gui_lock signal forwarding.')).toBeVisible()
})

test('No tab overflows the viewport width even with narrow viewports or stale widget zoom', async ({ page, dispatch }) => {
  test.setTimeout(180_000)
  await page.route('http://127.0.0.1:8777/**', (route) => route.abort())
  await page.addInitScript(() => { localStorage.setItem('vibeZoom', '2') })
  await page.goto(`${dispatch.url}/overview`)
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(nav).toBeVisible()
  for (const width of [1440, 1280, 1024, 768, 480]) {
    await page.setViewportSize({ width, height: 800 })
    for (const label of ['Overview', 'Staging', 'Inbox', 'SRE', 'System', 'System map', 'Overseer', 'Organism']) {
      await nav.getByRole('link', { name: label, exact: true }).click()
      await expect(nav.getByRole('link', { name: label, exact: true })).toHaveAttribute('aria-current', 'page')
      const metrics = await page.evaluate(() => {
        const cw = document.documentElement.clientWidth
        const maxRight = Math.max(0, ...[...document.querySelectorAll('body *')]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => r.right))
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: cw,
          maxRight: Math.round(maxRight),
          zoom: getComputedStyle(document.documentElement).zoom,
        }
      })
      expect(metrics.scrollWidth, `${label} scrollWidth at ${width}px`).toBeLessThanOrEqual(metrics.clientWidth)
      expect(metrics.maxRight, `${label} maxRight at ${width}px`).toBeLessThanOrEqual(metrics.clientWidth + 1)
      expect(Number(metrics.zoom), `${label} zoom`).toBe(1)
    }
  }
})
