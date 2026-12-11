import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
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
  const inbox = createServer(async (req, res) => {
    if (req.headers['x-cwf-key'] !== 'test-secret') { res.writeHead(403).end('{}'); return }
    if (req.url === '/api/items') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ items: [{ id: 'task:blocked', task_id: 'task', repo_key: 'repo', lane: 'decide', since: entered, question: 'Choose', options: ['Retry', 'Inspect'] }] }))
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
  assert.deepEqual(detail.prompt, { question: 'Choose', options: ['Retry', 'Inspect'], since: entered })
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'reply', choice: 'Retry', since: entered })
  assert.deepEqual(writes, [{ url: '/api/decide', body: { item_id: 'task:blocked', choice: 'Retry' } }])
  await app.request('/overseer/tasks/repo/task/actions', 'POST', { action: 'reply', choice: 'Nope', since: entered }, 409)
  assert.equal(writes.length, 1)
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
