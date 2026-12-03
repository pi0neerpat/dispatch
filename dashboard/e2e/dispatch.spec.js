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
  await expect(nav.getByRole('link')).toHaveText(['Overview', 'Staging', 'Inbox'])
  await expect(page.getByRole('region', { name: 'Staging board' })).toBeVisible()
  await nav.getByRole('link', { name: 'Overview' }).click()
  const map = page.getByRole('img', { name: 'cwf system map' })
  await expect(map.locator('rect').first()).toHaveCSS('rx', '20px')
  await map.evaluate((svg) => svg.style.setProperty('--map-radius-pill', '18px'))
  await expect(map.locator('rect').first()).toHaveCSS('rx', '18px')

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
    await expect(nav.getByRole('link')).toHaveText(['Overview', 'Staging', 'Inbox', 'Fixture tab'])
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
  await page.goto(`${dispatch.url}/overview`)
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
  expect(readFileSync(join(dispatch.stagingDir, slug, 'feedback.md'), 'utf8')).toContain('> Keep the launch plan in scope.')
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
