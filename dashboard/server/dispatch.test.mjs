import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fake, fixture, serveTest, waitFor } from './test-fixture.mjs'

const now = () => new Date(2026, 5, 1, 12)
const id = (draft) => `dispatch-${draft.slug}`
const observed = (draft, state = 'implementing') => ({ key: `owner__fixture/${id(draft)}`, state, pr: 17 })
const init = (config, failure = false) => {
  const log = join(config.root, 'cwf-argv')
  fake(config.cwfBin, `const args = process.argv.slice(2); fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
    ${failure ? `console.error('x'.repeat(2400) + ' COULD NOT INIT'); process.exit(9);` : 'setTimeout(() => {}, 130);'}`)
  return () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []
}

test('AS14: R17 dispatch with fake cwf verifies exact argv, lock, file and activity', async (t) => {
  const config = fixture(t)
  const argv = init(config)
  const { url, request, drafts } = await serveTest(t, config, { now })
  const draft = await request('/drafts', 'POST', { idea: 'Wire the dashboard' }, 201)
  const endpoint = `/drafts/${draft.slug}/dispatch`
  const first = request(endpoint, 'POST', { repo: 'fixture' })
  await waitFor(() => drafts.get(draft.slug).stage === 'dispatching')
  const duplicate = await fetch(`${url}${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"repo":"fixture"}' })
  assert.equal(duplicate.status, 409)
  const result = await first
  const repo = config.repos[0].path
  const path = join(repo, 'plans', '2026-06-01-wire-the-dashboard-spec.md')
  assert.deepEqual(argv(), [[
    'init', '--repo-dir', repo, '--spec', path, '--task-id', id(draft), '--reviewer', 'cubic',
    '--phase-harness', 'review=codex', '--codex-home', join(homedir(), '.codex-bravo'), '--start', '--part', 'first',
  ]])
  assert.equal(result.cwf_task, id(draft))
  assert.equal(result.stage, 'dispatched')
  assert.equal(result.spec_path, path)
  assert.equal(readFileSync(path, 'utf8'), 'Wire the dashboard\n')
  assert.equal(readFileSync(join(config.root, 'activity-log.md'), 'utf8').trim(), '- 2026-06-01 dispatched "Wire the dashboard" → fixture')
})

test('AS14: failure saves the stderr tail; explicit Retry does not re-init a cleared task', async (t) => {
  const config = fixture(t)
  const argv = init(config, true)
  const cleared = []
  const { request, schedule } = await serveTest(t, config, { now, readSnapshot: async () => ({ tasks: [], cleared }) })
  const draft = await request('/drafts', 'POST', { idea: 'Failed dispatch' }, 201)
  const endpoint = `/drafts/${draft.slug}/dispatch`
  const result = await request(endpoint, 'POST', { repo: 'fixture', start_at: '2026-05-31T12:00' })
  assert.equal(result.stage, 'blocked')
  assert.match(result.error, /COULD NOT INIT$/)
  assert.ok(result.error.length < 1700)
  await schedule.tick()
  assert.equal(argv().length, 1)
  cleared.push(observed(draft, 'done'))
  assert.equal((await request(endpoint, 'POST', {})).stage, 'dispatched')
  assert.equal(argv().length, 1)
})

test('AS14: startup reconciles stale dispatches and only retries an absent task', async (t) => {
  const config = fixture(t)
  const argv = init(config)
  let found, cleared, missing
  const readSnapshot = async () => ({ tasks: [observed(found)], cleared: [observed(cleared, 'done')] })
  const { request, drafts, schedule } = await serveTest(t, config, { now, readSnapshot }, (drafts) => {
    found = drafts.create('Found in snapshot')
    cleared = drafts.create('Cleared in snapshot')
    missing = drafts.create('Missing from snapshot')
    for (const draft of [found, cleared, missing]) {
      drafts.update(draft.slug, { stage: 'dispatching', cwf_task: id(draft), start_at: '2026-05-31T12:00', repo: 'fixture' })
      writeFileSync(drafts.path(draft.slug, '.dispatch.lock'), '0')
    }
  })
  assert.equal(drafts.get(found.slug).stage, 'dispatched')
  assert.equal(drafts.get(cleared.slug).stage, 'dispatched')
  assert.equal(drafts.get(missing.slug).stage, 'blocked')
  assert.equal(drafts.get(missing.slug).error, 'interrupted')
  const active = drafts.create('Already in progress')
  drafts.update(active.slug, { stage: 'dispatching', start_at: '2026-05-31T12:00', repo: 'fixture' })
  await schedule.tick()
  assert.deepEqual(argv(), [])
  assert.equal(drafts.get(active.slug).stage, 'dispatching')
  assert.equal((await request(`/drafts/${missing.slug}/dispatch`, 'POST', {})).stage, 'dispatched')
  assert.equal(argv().length, 1)
})

test('AS15: future start changes only repo and time; startup dispatches an overdue approved spec once', async (t) => {
  const config = fixture(t)
  const argv = init(config)
  let past
  const { request, drafts, schedule } = await serveTest(t, config, { now }, (drafts) => {
    past = drafts.create('Approved spec')
    drafts.write(past.slug, 'spec-v1.md', '# Reviewed v1\n')
    drafts.write(past.slug, 'spec-v2.md', '# Reviewed v2\n')
    drafts.update(past.slug, { repo: 'fixture', stage: 'review', mode: 'spec-first', start_at: '2026-05-31T12:00' })
  })
  await waitFor(() => drafts.get(past.slug).stage === 'dispatched')
  assert.equal(argv().length, 1)
  assert.equal(argv()[0][0], 'init')
  assert.equal(readFileSync(drafts.get(past.slug).spec_path, 'utf8'), '# Reviewed v2\n')
  assert.ok(argv()[0].includes('--start'))
  const future = await request('/drafts', 'POST', { idea: 'Future idea' }, 201)
  assert.deepEqual(await request(`/drafts/${future.slug}/dispatch`, 'POST', { repo: 'fixture', start_at: '2026-06-03T12:00' }),
    { ...future, repo: 'fixture', start_at: '2026-06-03T12:00' })
  await schedule.tick()
  assert.equal(argv().length, 1)
})
