import assert from 'node:assert/strict'
import { appendFile, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import { test } from 'node:test'
import { fake, fixture, serveTest } from './test-fixture.mjs'

async function taskFixture(config, state = 'paused') {
  const dir = join(config.cwfStateRoot, 'workflows', 'repo', 'task')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'task.json'), JSON.stringify({ engine: 'v2', task_id: 'task', repo_key: 'repo', state, step: 'build', pause_reason: state === 'paused' ? 'needs_human' : null, worktree: config.root, timestamps: { created: '2026-12-11T10:00:00Z' }, sre_attempts: [] }))
  await writeFile(join(dir, 'events.jsonl'), [
    { type: 'needs_human', at: '2026-12-11T10:01:00Z' },
    { type: 'sre_outcome', status: 'fixed', summary: 'repaired', at: '2026-12-11T10:02:00Z' },
  ].map(JSON.stringify).join('\n') + '\n')
  return dir
}

test('cockpit returns bounded task histories and resumes through guarded cwf CLI', async (t) => {
  const config = fixture(t)
  const dir = await taskFixture(config)
  const argsFile = join(config.root, 'args.json')
  fake(config.cwfBin, `
    const args = process.argv.slice(2)
    if (args[0] === 'status') console.log(JSON.stringify({ task_id: 'task', repo_key: 'repo', task_dir: ${JSON.stringify(dir)} }))
    else require('fs').writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(args))
  `)
  const overseer = join(config.cwfStateRoot, 'overseer')
  await mkdir(join(overseer, 'incidents', 'closed'), { recursive: true })
  await writeFile(join(overseer, 'runs.jsonl'), JSON.stringify({ kind: 'incident', key: 'repo/task:paused', outcome: 'repaired', actions: [{ type: 'resume', detail: 'fixed pause' }], started_at: '2026-12-11T10:03:00Z' }) + '\n')
  await writeFile(join(overseer, 'incidents', 'closed', 'repo_task_paused.json'), JSON.stringify({ key: 'repo/task:paused', task_dir: dir }))
  const app = await serveTest(t, config)
  const detail = await app.request('/overseer/tasks/repo/task')
  assert.equal(detail.task.task_id, 'task')
  assert.ok(detail.events.some((event) => event.type === 'needs_human'))
  assert.ok(Array.isArray(detail.sreHistory))
  assert.ok(Array.isArray(detail.overseerHistory))
  assert.equal(detail.overseerHistory[0].summary, 'repaired · resume · fixed pause')
  assert.ok(detail.sreHistory.some((entry) => entry.summary.includes('repaired')))
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'resume', message: 'fixed' })
  assert.deepEqual(JSON.parse(await readFile(argsFile, 'utf8')), ['resume', '--task=task', '--reason=fixed', '--expected-pause-reason=needs_human'])
  assert.equal(JSON.parse(await readFile(join(dir, 'task.json'), 'utf8')).state, 'paused')
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'delete' }, 400)
})

test('cockpit rejects resume for active tasks', async (t) => {
  const config = fixture(t)
  await taskFixture(config, 'active')
  const app = await serveTest(t, config)
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'resume', message: 'retry' }, 409)
})

test('cockpit links an archived local spec without a GitHub revision', async (t) => {
  const config = fixture(t)
  const dir = await taskFixture(config, 'terminal')
  const checkout = config.repos[0].path
  const worktree = join(config.root, 'removed-worktree')
  const path = join(checkout, 'plans', 'local spec.md')
  const task = JSON.parse(await readFile(join(dir, 'task.json'), 'utf8'))
  Object.assign(task, { worktree, primary_checkout: checkout, github_origin: 'https://github.com/example/repo',
    spec: { path: join(worktree, 'plans', 'local spec.md') } })
  await writeFile(join(dir, 'task.json'), JSON.stringify(task))
  await mkdir(join(checkout, 'plans'))
  await writeFile(path, '# Local spec\n<script>markup stays inert</script>\n')
  const app = await serveTest(t, config)
  const detail = await app.request('/overseer/tasks/repo/task')
  assert.equal(detail.telemetry.specUrl, '/api/overseer/tasks/repo/task/spec')
  const spec = await fetch(`${app.url}/overseer/tasks/repo/task/spec`)
  assert.equal(spec.status, 200)
  assert.match(spec.headers.get('content-type'), /^text\/plain\b/)
  assert.equal(await spec.text(), '# Local spec\n<script>markup stays inert</script>\n')

  await writeFile(path, Buffer.alloc(1_048_577))
  await app.request('/overseer/tasks/repo/task/spec', 'GET', undefined, 404)
  const outside = join(config.root, 'outside.md')
  await writeFile(outside, '# Outside checkout')
  await symlink(outside, join(checkout, 'plans', 'escaped.md'))
  task.spec.path = join(worktree, 'plans', 'escaped.md')
  await writeFile(join(dir, 'task.json'), JSON.stringify(task))
  assert.equal((await app.request('/overseer/tasks/repo/task')).telemetry.specUrl, null)
  await app.request('/overseer/tasks/repo/task/spec', 'GET', undefined, 404)
})

test('cockpit nudges legacy workflows through cwf manager and requires a message', async (t) => {
  const config = fixture(t)
  const dir = await taskFixture(config, 'active')
  const task = JSON.parse(await readFile(join(dir, 'task.json'), 'utf8'))
  task.engine = 'v1'
  task.state = 'implementing'
  task.pause_reason = undefined
  await writeFile(join(dir, 'task.json'), JSON.stringify(task))
  const argsFile = join(config.root, 'nudge.json')
  fake(config.cwfBin, `require('fs').writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)))`)
  const app = await serveTest(t, config)
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'nudge', message: '' }, 400)
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'nudge', message: 'continue' })
  assert.deepEqual(JSON.parse(await readFile(argsFile, 'utf8')), ['manager', 'wake', '--task=task', '--message=continue'])
})

test('cockpit replies through the authenticated cwf inbox and rejects stale choices', async (t) => {
  const config = fixture(t)
  const dir = await taskFixture(config)
  const entered = '2026-12-11T10:01:00Z'
  const task = JSON.parse(await readFile(join(dir, 'task.json'), 'utf8'))
  task.escalation = { question: 'Choose', options: ['Retry', 'Inspect'] }
  task.timestamps.state_entered = entered
  await writeFile(join(dir, 'task.json'), JSON.stringify(task))
  await writeFile(join(config.cwfStateRoot, 'workflows/inbox-key'), 'test-secret')
  const writes = []
  const decisions = [
    { id: 'task:blocked', task_id: 'task', repo_key: 'repo', lane: 'decide', condition: 'blocked', since: entered, question: 'Choose', options: ['Retry', 'Inspect'] },
    { id: 'task:other', task_id: 'task', repo_key: 'repo', lane: 'decide', since: entered, question: 'Review?', options: ['Review', 'Defer'] },
  ]
  const inbox = createServer(async (req, res) => {
    if (req.headers['x-cwf-key'] !== 'test-secret') { res.writeHead(403).end('{}'); return }
    if (req.url === '/api/items') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ items: decisions }))
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    writes.push({ url: req.url, body: JSON.parse(body) })
    res.setHeader('content-type', 'application/json')
    res.end('{"result":"decided"}')
  })
  await new Promise((resolve) => inbox.listen(0, '127.0.0.1', resolve))
  t.after(() => inbox.close())
  config.inboxPort = inbox.address().port
  const app = await serveTest(t, config)
  const detail = await app.request('/overseer/tasks/repo/task')
  assert.deepEqual(detail.prompt, { id: 'task:blocked', question: 'Choose', options: ['Retry', 'Inspect'], since: entered, sender: 'sre' })
  assert.deepEqual(detail.prompts.map(({ sender }) => sender), ['sre', 'overseer'])
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'reply', choice: 'Retry', since: entered })
  assert.deepEqual(writes, [{ url: '/api/decide', body: { item_id: 'task:blocked', choice: 'Retry' } }])
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'reply', choice: 'Nope', since: entered }, 409)
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'reply', itemId: 'task:other', choice: 'Retry', since: entered }, 409)
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'reply', itemId: 'task:other', choice: 'Review', since: entered })
  assert.equal(writes.length, 2)
  assert.deepEqual(writes.at(-1), { url: '/api/decide', body: { item_id: 'task:other', choice: 'Review' } })
  const ready = JSON.parse(await readFile(join(dir, 'task.json'), 'utf8'))
  ready.state = 'ready_for_human'
  ready.pause_reason = null
  await writeFile(join(dir, 'task.json'), JSON.stringify(ready))
  const reviewItem = { id: 'task:review', task_id: 'task', repo_key: 'repo', lane: 'review', condition: 'product_review' }
  inbox.removeAllListeners('request')
  inbox.on('request', async (req, res) => {
    if (req.headers['x-cwf-key'] !== 'test-secret') { res.writeHead(403).end('{}'); return }
    if (req.url === '/api/items') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ items: [reviewItem] })); return }
    let body = ''; for await (const chunk of req) body += chunk
    writes.push({ url: req.url, body: JSON.parse(body) }); res.setHeader('content-type', 'application/json'); res.end('{"result":"sent"}')
  })
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'feedback', message: 'ship it' })
  assert.deepEqual(writes.at(-1), { url: '/api/feedback', body: { task_id: 'task', text: 'ship it' } })
})

test('cockpit exposes event-backed phase timing and safe task links', async (t) => {
  const config = fixture(t)
  config.codexHome = join(config.root, 'codex-home')
  config.claudeConfigDir = join(config.root, 'claude-home')
  const dir = await taskFixture(config, 'active')
  const now = Date.now()
  const task = JSON.parse(await readFile(join(dir, 'task.json'), 'utf8'))
  task.timestamps.created = new Date(now - 10_000).toISOString()
  task.github_origin = 'https://github.com/example/repo.git'
  task.pr = 42
  task.spec = { path: join(config.root, 'plans', 'task.md'), revision: 'a'.repeat(40) }
  task.step = 'review'
  task.session = { step: 'review', model: 'opus', harness: 'claude', ended: false }
  await writeFile(join(dir, 'task.json'), JSON.stringify(task))
  await writeFile(join(dir, 'events.jsonl'), [
    { type: 'session_start', session_id: 'build-1', phase: 'build', harness: 'codex', model: 'gpt-6.2-sol', at: new Date(now - 8_000).toISOString() },
    { type: 'session_end', session_id: 'build-1', at: new Date(now - 4_000).toISOString() },
    { type: 'session_start', session_id: 'review-1', phase: 'review', harness: 'claude', model: 'opus', at: new Date(now - 3_000).toISOString() },
    { type: 'session_start', session_id: 'sre-1', phase: 'sre', harness: 'claude', model: 'sre-model', at: new Date(now - 2_000).toISOString() },
  ].map(JSON.stringify).join('\n') + '\n')
  await mkdir(join(dir, 'sre'))
  await writeFile(join(dir, 'sre', 'worker-sre-1.json'), JSON.stringify({ type: 'result',
    total_cost_usd: 0.42, usage: { input_tokens: 20, output_tokens: 30, cache_read_input_tokens: 500 },
  }))
  await writeFile(join(dir, 'sre', 'worker-stale.json'), JSON.stringify({ type: 'result', total_cost_usd: 99 }))
  await mkdir(join(dir, 'results'))
  await writeFile(join(dir, 'results', 'build-1.json'), JSON.stringify({ session_id: 'build-1',
    usage: { input_tokens: 50, output_tokens: 50, cached_input_tokens: 10 },
  }))
  const app = await serveTest(t, config)
  const detail = await app.request('/overseer/tasks/repo/task')
  assert.deepEqual(detail.telemetry.sessions.map(({ phase, start, end, seconds, active }) => ({
    phase, start, end, seconds: end !== null ? seconds : seconds >= 2, active,
  })), [
    { phase: 'build', start: 2, end: 6, seconds: 4, active: false },
    { phase: 'review', start: 7, end: null, seconds: true, active: true },
    { phase: 'sre', start: 8, end: null, seconds: true, active: true },
  ])
  assert.equal(detail.telemetry.model.name, 'opus')
  assert.equal(detail.telemetry.model.harness, 'claude')
  task.session.ended = true
  await writeFile(join(dir, 'task.json'), JSON.stringify(task))
  assert.equal((await app.request('/overseer/tasks/repo/task')).telemetry.model.name, 'opus')
  assert.ok(detail.telemetry.wallSeconds >= detail.telemetry.agentSeconds)
  assert.equal(detail.telemetry.usage.tokens, 650)
  assert.ok(Math.abs(detail.telemetry.usage.costUsd - 0.4202905) < 1e-9)
  assert.equal(detail.telemetry.usage.costEstimated, true)
  assert.equal(detail.telemetry.specUrl, `https://github.com/example/repo/blob/${'a'.repeat(40)}/plans/task.md`)
  assert.equal(detail.telemetry.prUrl, 'https://github.com/example/repo/pull/42')

  task.state = 'terminal'
  task.session = null
  task.spec.path = join(config.root, '..', 'plans', 'another.md')
  task.timestamps.updated = new Date(now).toISOString()
  await writeFile(join(dir, 'task.json'), JSON.stringify(task))
  await appendFile(join(dir, 'events.jsonl'), JSON.stringify({
    type: 'session_end', session_id: 'review-1', at: new Date(now - 2_000).toISOString(),
  }) + '\n')
  await appendFile(join(dir, 'events.jsonl'), JSON.stringify({
    type: 'v2_state', to: 'terminal', at: new Date(now - 2_000).toISOString(),
  }) + '\n')
  const terminal = await app.request('/overseer/tasks/repo/task')
  assert.equal(terminal.telemetry.wallSeconds, 8)
  assert.equal(terminal.telemetry.agentSeconds, 5)
  assert.equal(terminal.telemetry.model.name, 'opus')
  assert.equal(terminal.telemetry.specUrl, null)
})

test('workflow cost average counts one recorded total per task across states', async (t) => {
  const config = fixture(t)
  for (const [task_id, state, cost] of [
    ['done', 'terminal', 6], ['open', 'active', 3], ['free', 'cancelled', 0], ['missing', 'done', null],
  ]) {
    const dir = join(config.cwfStateRoot, 'workflows', 'repo', task_id)
    await mkdir(join(dir, 'results'), { recursive: true })
    await writeFile(join(dir, 'task.json'), JSON.stringify({ task_id, repo_key: 'repo', state }))
    await writeFile(join(dir, 'events.jsonl'), JSON.stringify({
      type: 'session_start', session_id: 'session-1', at: '2026-12-11T10:01:00Z',
    }) + '\n')
    await writeFile(join(dir, 'results', 'session-1.json'), JSON.stringify({ total_cost_usd: cost }))
  }
  const app = await serveTest(t, config)
  assert.deepEqual(await app.request('/overseer/workflow-cost-average'), {
    averageCostUsd: 3, workflowCount: 3, averageWallSeconds: null, averageAgentSeconds: null,
  })
})

test('workflow time averages come from the Receipts collector, independently of recorded costs', async (t) => {
  const config = fixture(t)
  const widget = join(config.widgetDir, 'proof.widget')
  await mkdir(widget)
  const receipts = { features: [{ active_h: 3.4, wall_h: 8.2 }, { active_h: 0, wall_h: 2.1 }] }
  await writeFile(join(widget, 'collect.py'), `print(${JSON.stringify(JSON.stringify(receipts))})\n`)
  config.cwfStateRoot = join(config.root, '.local/state/clauffice')
  const cache = join(config.root, 'Library/Caches')
  await mkdir(cache, { recursive: true })
  await writeFile(join(cache, 'vibe-proof.json'), JSON.stringify({ cached: { cost: 6 } }))
  const at = (seconds) => new Date(Date.UTC(2026, 11, 11, 10, 0, seconds)).toISOString()
  for (const [task_id, state, cost, wall, agent] of [
    ['cached', 'done', null, 180, 60], ['wall-only', 'terminal', 4, 300, null],
    ['agent-only', 'done', 2, null, 120], ['open', 'active', 8, 400, 180],
    ['no-cost', 'done', null, 600, 500],
  ]) {
    const dir = join(config.cwfStateRoot, 'workflows', 'repo', task_id)
    await mkdir(join(dir, 'results'), { recursive: true })
    const timestamps = wall === null ? {} : { created: at(0), updated: at(wall) }
    await writeFile(join(dir, 'task.json'), JSON.stringify({ task_id, repo_key: 'repo', state, timestamps, worktree: config.root }))
    const events = [{ type: 'session_start', session_id: 'session-1', at: at(0) }]
    if (agent !== null) events.push({ type: 'session_end', session_id: 'session-1', at: at(agent) })
    await writeFile(join(dir, 'events.jsonl'), events.map(JSON.stringify).join('\n') + '\n')
    if (cost !== null) await writeFile(join(dir, 'results', 'session-1.json'), JSON.stringify({ total_cost_usd: cost }))
  }
  const app = await serveTest(t, config)
  const homedir = t.mock.method(os, 'homedir', () => config.root)
  syncBuiltinESMExports()
  try {
    const { averageWallSeconds, ...averages } = await app.request('/overseer/workflow-cost-average')
    assert.ok(Math.abs(averageWallSeconds - 18540) < 1e-9)
    assert.deepEqual(averages, { averageCostUsd: 5, workflowCount: 4, averageAgentSeconds: 6120 })
  } finally {
    homedir.mock.restore()
    syncBuiltinESMExports()
  }
})

test('cockpit totals legacy sessions beyond the recent event history and uses the recorded finish', async (t) => {
  const config = fixture(t)
  const dir = await taskFixture(config, 'done')
  const task = JSON.parse(await readFile(join(dir, 'task.json'), 'utf8'))
  task.timestamps.state_entered = '2026-12-11T10:10:00Z'
  task.timestamps.updated = '2026-12-11T10:20:00Z'
  await writeFile(join(dir, 'task.json'), JSON.stringify(task))
  await writeFile(join(dir, 'events.jsonl'), [
    { type: 'session_start', at: '2026-12-11T10:01:00Z' },
    { type: 'session_end', at: '2026-12-11T10:04:00Z' },
    ...Array.from({ length: 401 }, () => ({ type: 'unrelated' })),
    { type: 'session_start', at: '2026-12-11T10:05:00Z' },
    { type: 'session_end', at: '2026-12-11T10:06:00Z' },
  ].map(JSON.stringify).join('\n') + '\n')
  const app = await serveTest(t, config)
  const { telemetry } = await app.request('/overseer/tasks/repo/task')
  assert.equal(telemetry.agentSeconds, 240)
  assert.equal(telemetry.wallSeconds, 600)
})

test('cockpit counts task rollouts once and estimates unreported costs', async (t) => {
  const config = fixture(t)
  config.codexHome = join(config.root, 'codex-home')
  config.claudeConfigDir = join(config.root, 'claude-home')
  const bravo = join(config.root, 'codex-bravo')
  const dir = await taskFixture(config, 'terminal')
  const time = (seconds) => new Date(Date.UTC(2026, 11, 11, 19, 0, seconds)).toISOString()
  const event = (session_id, phase, harness, model, seconds, extra = {}) =>
    ({ type: 'session_start', session_id, phase, harness, model, at: time(seconds), ...extra })
  const jsonl = (items) => items.map(JSON.stringify).join('\n') + '\n'
  await writeFile(join(dir, 'events.jsonl'), jsonl([
    event('synthetic-build', 'build', 'codex', 'gpt-6.2-sol', 0, { codex_home: bravo }),
    event('resumed-build', 'build', 'codex', 'gpt-6.2-sol', 40, { thread_id: 'native-build', codex_home: bravo }),
    event('reported-verify', 'verify', 'codex', 'gpt-6.2-sol', 60, { thread_id: 'native-verify' }),
    event('verify-alias', 'verify', 'codex', 'gpt-6.2-sol', 80, { thread_id: 'native-verify' }),
    event('unknown-model', 'review_fix', 'codex', 'new-model', 100, { thread_id: 'native-fix' }),
    event('native-review', 'review', 'claude', 'opus', 120),
  ]))
  const rollout = async (home, id, cwd, at, total) => {
    const sessions = join(home, 'sessions', '2026', '12', '11')
    await mkdir(sessions, { recursive: true })
    const entry = (seconds, usage) => ({ timestamp: time(seconds), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage } } })
    await writeFile(join(sessions, `rollout-2026-12-11T11-00-00-${id}.jsonl`), jsonl([
      { type: 'session_meta', payload: { id, cwd, timestamp: at } },
      entry((Date.parse(at) - Date.parse(time(0))) / 1000 + 5, { total_tokens: 1 }),
      entry((Date.parse(at) - Date.parse(time(0))) / 1000 + 10, total),
      { type: 'event_msg', payload: { type: 'token_count', info: null } },
    ]) + '{incomplete')
  }
  await rollout(bravo, 'native-build', config.root, time(2), {
    input_tokens: 100, cached_input_tokens: 40, output_tokens: 20, total_tokens: 120,
  })
  await rollout(bravo, 'unrelated', join(config.root, 'other'), time(3), { total_tokens: 9_000 })
  await rollout(config.codexHome, 'native-verify', config.root, time(62), { total_tokens: 8_000 })
  await rollout(config.codexHome, 'native-fix', config.root, time(102), { total_tokens: 50 })
  await mkdir(join(dir, 'results'))
  await writeFile(join(dir, 'results', 'reported-verify.json'), JSON.stringify({
    session_id: 'reported-verify', usage: { total_tokens: 55 }, total_cost_usd: 0.12,
  }))
  const projects = join(config.claudeConfigDir, 'projects')
  const claudeProject = join(projects, config.root.replace(/[^a-z0-9-]/gi, '-'))
  await mkdir(claudeProject, { recursive: true })
  const assistant = (output_tokens) => ({ timestamp: time(120 + output_tokens), type: 'assistant', message: { id: 'msg-1', model: 'claude-opus-5-5',
    usage: { input_tokens: 10, cache_read_input_tokens: 30, cache_creation_input_tokens: 5, output_tokens },
  } })
  await writeFile(join(claudeProject, 'native-review.jsonl'), jsonl([assistant(1), assistant(15)]))
  await mkdir(join(projects, 'unrelated'))
  await writeFile(join(projects, 'unrelated', 'native-review.jsonl'), jsonl([assistant(9_000)]))
  await appendFile(join(dir, 'events.jsonl'), jsonl(Array.from({ length: 400 }, () => ({ type: 'status_update' }))))

  const app = await serveTest(t, config)
  const { telemetry: { usage } } = await app.request('/overseer/tasks/repo/task')
  assert.equal(usage.tokens, 120 + 55 + 50 + 60)
  assert.equal(usage.costEstimated, true)
  assert.deepEqual(usage.series.map(({ timestamp, tokens }) => [timestamp, tokens]), [
    [time(7), 1], [time(12), 120], [time(60), 175], [time(107), 176], [time(112), 225], [time(135), 285],
  ])
  assert.ok(Math.abs(usage.series[2].costUsd - (0.12 + 162 / 1e6)) < 1e-9)
  assert.ok(Math.abs(usage.series.at(-1).costUsd - usage.costUsd) < 1e-9)
  assert.ok(Math.abs(usage.costUsd - (0.12 + (162 + 50 + 463.75) / 1e6)) < 1e-9)
})
