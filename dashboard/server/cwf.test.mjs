import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { serveTest, fixture, fake } from './test-fixture.mjs'

test('default snapshot reads share one collector and cwf snapshot retains cleared', async (t) => {
  const config = fixture(t)
  const count = join(config.root, 'runs')
  const collector = join(config.vibeOverlayDir, 'cwf', 'cfw_collect.py')
  mkdirSync(join(config.vibeOverlayDir, 'cwf'), { recursive: true })
  writeFileSync(collector, '# fake collector entrypoint\n')
  config.pythonBin = config.cwfBin
  fake(config.pythonBin, `
    const calls = fs.existsSync(${JSON.stringify(count)}) ? fs.readFileSync(${JSON.stringify(count)}, 'utf8').trim().split('\\n').length + 1 : 1
    fs.appendFileSync(${JSON.stringify(count)}, 'run\\n')
    if (calls === 1) process.exit(1)
    setTimeout(() => console.log(JSON.stringify({ tasks: [], cleared: [{ task_id: 'done' }] })), 40)
  `)
  const { request } = await serveTest(t, config)
  await request('/overseer/snapshot', 'GET', undefined, 503)
  const [overseer, cwf] = await Promise.all([
    request('/overseer/snapshot'), request('/cwf/snapshot'),
  ])
  assert.deepEqual(overseer, { tasks: [], agentActive: false, inspecting: [] })
  assert.deepEqual(cwf, { tasks: [], cleared: [{ task_id: 'done' }] })
  assert.deepEqual(await request('/cwf/snapshot'), cwf)
  assert.equal(readFileSync(count, 'utf8').trim().split('\n').length, 2)
  await new Promise((resolve) => setTimeout(resolve, 1050))
  assert.deepEqual(await request('/cwf/snapshot'), cwf)
  assert.equal(readFileSync(count, 'utf8').trim().split('\n').length, 3)
})
import { isTaskDone, taskStatusLabel } from '../src/lib/cwfSnapshot.js'
import { parseStepins, readTaskDetail } from './observability.js'

test('AS7: defaults, health, and repo profiles pass through from cwf CLI; invalid output returns null', async (t) => {
  const config = fixture(t)
  const { request } = await serveTest(t, config)
  assert.equal(await request('/cwf/defaults'), null)
  assert.equal(await request('/cwf/health'), null)
  assert.equal(await request('/cwf/repos'), null)
  fake(config.cwfBin, 'process.exit(1)')
  assert.equal(await request('/cwf/defaults'), null)
  fake(config.cwfBin, 'console.log("invalid")')
  assert.equal(await request('/cwf/defaults'), null)
  fake(config.cwfBin, `
    const cmd = process.argv.slice(2).join(' ');
    if (cmd === 'defaults --json') console.log(JSON.stringify({ verify_model: 'fixture-model' }));
    else if (cmd === 'health --json') console.log(JSON.stringify({ ok: true, current_sha: 'abcdef123456' }));
    else if (cmd === 'repo list --json') console.log(JSON.stringify({ _default: { codex_home: '/tmp/.codex-bravo' } }));
    else process.exit(1);
  `)
  assert.deepEqual(await request('/cwf/defaults'), { verify_model: 'fixture-model' })
  assert.deepEqual(await request('/cwf/health'), { ok: true, current_sha: 'abcdef123456' })
  assert.deepEqual(await request('/cwf/repos'), { _default: { codex_home: '/tmp/.codex-bravo' } })
})

test('CWF v2 snapshot helpers recognize terminal outcomes and format step/outcome labels', () => {
  assert.equal(isTaskDone({ state: 'done' }), true)
  assert.equal(isTaskDone({ state: 'cleanup' }), true)
  assert.equal(isTaskDone({ state: 'merged' }), true)
  assert.equal(isTaskDone({ state: 'terminal' }), true)
  assert.equal(isTaskDone({ state: 'terminal', outcome: 'merged' }), true)
  assert.equal(isTaskDone({ state: 'terminal', outcome: 'cancelled' }), false)
  assert.equal(isTaskDone({ state: 'active', step: 'verify' }), false)
  assert.equal(taskStatusLabel({ state: 'active', step: 'verify' }), 'active · verify')
  assert.equal(taskStatusLabel({ state: 'terminal', outcome: 'merged' }), 'terminal · merged')
  assert.equal(taskStatusLabel({ state: 'implementing' }), 'implementing')
  assert.deepEqual(parseStepins('step-ins since 2026-11-20\n  usage_limit 4\n  permissions 2\n  total 6\n', '2026-11-20'),
    { since: '2026-11-20', rows: [{ cause: 'usage_limit', count: 4 }, { cause: 'permissions', count: 2 }], total: 6 })
})

test('Task detail endpoint reads v2 task artifacts and rejects path traversal / escapes', async (t) => {
  const config = fixture(t)
  const workflows = join(config.cwfStateRoot, 'workflows')
  const taskDir = join(workflows, 'owner__repo', 'v2-task')
  mkdirSync(join(taskDir, 'results'), { recursive: true })
  mkdirSync(join(taskDir, 'sre'), { recursive: true })
  writeFileSync(join(taskDir, 'task.json'), JSON.stringify({ engine: 'v2', task_id: 'v2-task', state: 'terminal', outcome: 'merged' }))
  writeFileSync(join(taskDir, 'watcher-config.json'), JSON.stringify({ codex_home: '/tmp/.codex-bravo' }))
  writeFileSync(join(taskDir, 'events.jsonl'), '{"type":"v2_state","to":"active","step":"build","at":"2026-12-05T10:00:00Z"}\n')
  writeFileSync(join(taskDir, 'results', 's1.json'), JSON.stringify({ step: 'verify', status: 'PASS', summary: 'All green', at: '2026-12-05T10:10:00Z' }))
  writeFileSync(join(taskDir, 'review-package-abc1234.md'), '# Review Package\nEverything passed.\n')
  writeFileSync(join(taskDir, 'sre', 'gate-s1.log'), 'unittest ok\n')
  writeFileSync(join(config.root, 'outside.json'), JSON.stringify({ secret: true }))
  mkdirSync(join(config.root, 'outside-task'))
  writeFileSync(join(config.root, 'outside-task', 'task.json'), JSON.stringify({ secret: true }))
  symlinkSync(join(config.root, 'outside-task'), join(workflows, 'owner__repo', 'escape-link'))

  const { request } = await serveTest(t, config)
  const detail = await request('/cwf/tasks/owner__repo/v2-task')
  assert.equal(detail.key, 'owner__repo/v2-task')
  assert.equal(detail.task.outcome, 'merged')
  assert.equal(detail.watcherConfig.codex_home, '/tmp/.codex-bravo')
  assert.equal(detail.events.length, 1)
  assert.equal(detail.results[0].status, 'PASS')
  assert.equal(detail.reviewPackage.name, 'review-package-abc1234.md')
  assert.match(detail.reviewPackage.content, /Everything passed/)
  assert.equal(detail.sreArtifacts[0].name, 'gate-s1.log')

  await request('/cwf/tasks/owner__repo/missing', 'GET', undefined, 404)
  await request('/cwf/tasks/owner__repo/a%2fb', 'GET', undefined, 400)
  await request('/cwf/tasks/owner__repo/escape-link', 'GET', undefined, 400)
  await assert.rejects(() => readTaskDetail(config, 'owner__repo', '..'), { status: 400 })
})

test('System observability endpoint combines CLI outputs and state files with graceful fallback', async (t) => {
  const config = fixture(t)
  const workflows = join(config.cwfStateRoot, 'workflows')
  const nowIso = new Date().toISOString()
  mkdirSync(join(workflows, 'kernel'), { recursive: true })
  writeFileSync(join(workflows, 'kernel', 'state.json'), JSON.stringify({ current_sha: 'abcdef123456', lkg_sha: 'abcdef123456', last_rollback: null }))
  writeFileSync(join(workflows, 'kernel', 'events.jsonl'), JSON.stringify({ type: 'deploy_promoted', sha: 'abcdef123456', at: nowIso }) + '\n')
  writeFileSync(join(workflows, 'codex-cooldowns.json'), JSON.stringify({ '/Users/admin/.codex-bravo': { reset_at: nowIso, task_id: 't1' } }))
  writeFileSync(join(workflows, 'sre-self-fixes.jsonl'), JSON.stringify({ at: nowIso, sha: 'abcdef1', pr: 99 }) + '\n')
  writeFileSync(join(workflows, 'runbook.md'), '# Runbook\n- Always check gui.lock\n')
  writeFileSync(join(workflows, 'weekly-retro.txt'), 'Weekly CWF retro\nUsage limit affected 2 tasks.\n')
  writeFileSync(join(workflows, 'hook-errors.log'), 'line 1\nline 2\n')
  mkdirSync(join(config.cwfShareRoot, 'releases', 'abcdef123456'), { recursive: true })
  symlinkSync('releases/abcdef123456', join(config.cwfShareRoot, 'current'))
  symlinkSync('releases/abcdef123456', join(config.cwfShareRoot, 'lkg'))

  fake(config.cwfBin, `
    const args = process.argv.slice(2);
    if (args[0] === 'health') console.log(JSON.stringify({ ok: true, current_sha: 'abcdef123456', daemons: { watch: { ok: true, restarts: 1 } }, disk: { free_gib: 22.5 } }));
    else if (args[0] === 'defaults' && args.includes('--repo-dir')) console.log(JSON.stringify({ kind: 'node', evidence_mode: 'cli', suites: ['test'] }));
    else if (args[0] === 'defaults') console.log(JSON.stringify({ verify_model: 'gpt-6.1-terra' }));
    else if (args[0] === 'repo') console.log(JSON.stringify({ _default: { codex_homes: ['/Users/admin/.codex-bravo'] } }));
    else if (args[0] === 'telemetry') console.log(JSON.stringify([{ type: 'disk_reclaimed', bytes_freed: 1024 }]));
    else if (args[0] === 'stepins') console.log('step-ins since 2026-11-20\\n  usage_limit 3\\n  total 3\\n');
    else if (args[0] === 'drift') console.log('fixture: ok (2026-12-01)');
    else process.exit(1);
  `)

  const { request } = await serveTest(t, config)
  const sys = await request('/cwf/system')
  assert.equal(sys.health.ok, true)
  assert.equal(sys.releases.current, 'abcdef123456')
  assert.equal(sys.releases.staged.length, 1)
  assert.equal(sys.kernel.events.length, 1)
  assert.equal(sys.sre.selfFixes24h, 1)
  assert.equal(sys.sre.haltedByRollback, false)
  assert.match(sys.sre.runbook.text, /gui\.lock/)
  assert.match(sys.weeklyRetro.text, /Usage limit/)
  assert.equal(sys.logs.hookErrors.tail.length, 2)
  assert.equal(sys.logs.needsHuman.exists, false)
  assert.equal(sys.stepins.total, 3)
  assert.equal(sys.drift, 'fixture: ok (2026-12-01)')
  assert.equal(sys.repoDefaults[0].name, 'fixture')
  assert.equal(sys.repoDefaults[0].defaults.evidence_mode, 'cli')
  assert.equal('path' in sys.repoDefaults[0], false)
})

test('SRE overview aggregates active SRE work, self-fix + gate timeout, and post-resume history', async (t) => {
  const config = fixture(t)
  const workflows = join(config.cwfStateRoot, 'workflows')
  const nowIso = new Date().toISOString()

  // Empty state returns zeroed summary
  const { request } = await serveTest(t, config)
  const empty = await request('/cwf/sre')
  assert.equal(empty.summary.workflows, 0)
  assert.deepEqual(empty.workflows, [])

  // 1) Clean v2 task with zero SRE activity should be excluded
  const cleanDir = join(workflows, 'owner__repo', 'clean-task')
  mkdirSync(cleanDir, { recursive: true })
  writeFileSync(join(cleanDir, 'task.json'), JSON.stringify({ engine: 'v2', task_id: 'clean-task', state: 'terminal', outcome: 'merged', sre_strikes: 0 }))

  // 2) Active SRE currently running
  const liveDir = join(workflows, 'owner__repo', 'live-sre')
  mkdirSync(liveDir, { recursive: true })
  writeFileSync(join(liveDir, 'task.json'), JSON.stringify({
    engine: 'v2', task_id: 'live-sre', repo: 'owner/repo', state: 'active', step: 'sre', sre_strikes: 1,
    sre_anomaly: { reason: 'low_disk', detail: '4.2 GiB free', resume_step: 'build' },
    session: { id: 'sess-live', step: 'sre', harness: 'claude', model: 'opus', started_at: '2026-12-08T06:20:00Z', ended: false },
    timestamps: { updated: '2026-12-08T06:20:01Z' },
  }))
  writeFileSync(join(liveDir, 'events.jsonl'), [
    JSON.stringify({ type: 'v2_anomaly', reason: 'low_disk', detail: '4.2 GiB free', resume_step: 'build', at: '2026-12-08T06:19:50Z' }),
    JSON.stringify({ type: 'session_start', phase: 'sre', harness: 'claude', model: 'opus', session_id: 'sess-live', at: '2026-12-08T06:20:00Z' }),
  ].join('\n') + '\n')

  // 3) Paused workflow with SELF_FIX followed by sre_gate timeout (task.json overwrote attempt status)
  const gateDir = join(workflows, 'owner__repo', 'gate-timeout')
  mkdirSync(join(gateDir, 'results'), { recursive: true })
  writeFileSync(join(gateDir, 'task.json'), JSON.stringify({
    engine: 'v2', task_id: 'gate-timeout', repo: 'owner/repo', state: 'paused', step: 'build', pause_reason: 'sre_timeout', sre_strikes: 2,
    sre_anomaly: { reason: 'gui_lock_timeout', detail: 'lock busy 600s', resume_step: 'build' },
    sre_attempts: [{ reason: 'gui_lock_timeout', session_id: 'sess-fix', status: 'sre_timeout', summary: 'sre_gate reached its wall-clock limit.' }],
    escalation: { question: 'sre_timeout: sre_gate reached its wall-clock limit.' },
    timestamps: { updated: '2026-12-08T06:19:10Z' },
  }))
  writeFileSync(join(gateDir, 'events.jsonl'), [
    JSON.stringify({ type: 'v2_anomaly', reason: 'gui_lock_timeout', detail: 'lock busy 600s', resume_step: 'build', at: '2026-12-08T05:47:56Z' }),
    JSON.stringify({ type: 'session_start', phase: 'sre', harness: 'claude', model: 'opus', session_id: 'sess-fix', at: '2026-12-08T06:03:53Z' }),
    JSON.stringify({ type: 'session_end', phase: 'sre', session_id: 'sess-fix', at: '2026-12-08T06:10:39Z' }),
    JSON.stringify({ type: 'session_start', phase: 'sre_gate', harness: 'claude', model: 'opus', session_id: 'sess-gate', at: '2026-12-08T06:12:52Z' }),
    JSON.stringify({ type: 'session_end', phase: 'sre_gate', session_id: 'sess-gate', at: '2026-12-08T06:19:10Z' }),
    JSON.stringify({ type: 'sre_outcome', status: 'sre_timeout', summary: 'sre_gate reached its wall-clock limit.', at: '2026-12-08T06:19:10Z' }),
  ].join('\n') + '\n')
  writeFileSync(join(gateDir, 'results', 'sess-fix.json'), JSON.stringify({
    step: 'sre', session_id: 'sess-fix', status: 'SELF_FIX', summary: 'Patched signal forwarding in gui_lock.',
    artifacts: ['/Users/admin/secret/path/proof-gui-lock.log'], at: '2026-12-08T06:10:30Z',
  }))

  // 4) Terminal workflow whose sre_strikes/sre_attempts were cleared on human resume
  const resumedDir = join(workflows, 'owner__repo', 'post-resume')
  mkdirSync(join(resumedDir, 'results'), { recursive: true })
  writeFileSync(join(resumedDir, 'task.json'), JSON.stringify({
    engine: 'v2', task_id: 'post-resume', repo: 'owner/repo', pr: 94, state: 'terminal', outcome: 'merged', sre_strikes: 0,
    timestamps: { updated: '2026-12-06T00:52:11Z' },
  }))
  writeFileSync(join(resumedDir, 'events.jsonl'), [
    JSON.stringify({ type: 'v2_anomaly', reason: 'account_limit', detail: 'Codex usage limit', resume_step: 'build', at: '2026-12-05T20:48:30Z' }),
    JSON.stringify({ type: 'session_start', phase: 'sre', harness: 'claude', model: 'opus', session_id: 'sess-old', at: '2026-12-05T20:49:01Z' }),
    JSON.stringify({ type: 'session_end', phase: 'sre', session_id: 'sess-old', at: '2026-12-05T20:50:05Z' }),
    JSON.stringify({ type: 'sre_outcome', status: 'sre_turn_limit', summary: 'Gear 2 turn cap reached.', at: '2026-12-05T20:50:05Z' }),
  ].join('\n') + '\n')
  writeFileSync(join(resumedDir, 'results', 'sess-old.json'), JSON.stringify({
    step: 'sre', session_id: 'sess-old', status: 'TURN_LIMIT', summary: 'Gear 2 turn cap reached.', at: '2026-12-05T20:49:52Z',
  }))
  writeFileSync(join(workflows, 'sre-self-fixes.jsonl'), JSON.stringify({ at: nowIso, merged_sha: 'abc1234', task_id: 'gate-timeout' }) + '\n')
  // Mark post-resume (terminal) and live-sre (active, NOT clearable) in cleared.json; only clearable states archive.
  writeFileSync(config.clearedFile, JSON.stringify({ keys: ['owner__repo/post-resume', 'owner__repo/live-sre'] }))

  const data = await request('/cwf/sre')
  assert.equal(data.summary.workflows, 3)
  assert.equal(data.summary.active, 1)
  assert.equal(data.summary.paused, 1)
  assert.equal(data.summary.archived, 1)
  assert.equal(data.summary.wakes, 3)
  assert.equal(data.summary.selfFixes24h, 1)
  // Sorted: active SRE -> paused -> archived terminal
  assert.deepEqual(data.workflows.map((w) => w.task_id), ['live-sre', 'gate-timeout', 'post-resume'])
  assert.deepEqual(data.workflows.map((w) => w.archived), [false, false, true])
  assert.equal(data.workflows[0].activeSre.reason, 'low_disk')
  assert.equal(data.workflows[0].interventions[0].status, 'IN_PROGRESS')
  // Reverse chronological order: newest intervention (sre_gate timeout) before older (SELF_FIX); artifact paths stripped to basenames
  assert.deepEqual(data.workflows[1].interventions.map((i) => `${i.step}:${i.status}`), ['sre_gate:sre_timeout', 'sre:SELF_FIX'])
  assert.deepEqual(data.workflows[1].interventions[1].artifacts, ['proof-gui-lock.log'])
  // Post-resume history preserved despite sre_strikes === 0 in task.json
  assert.equal(data.workflows[2].interventions[0].status, 'TURN_LIMIT')
  assert.equal(data.workflows[2].outcome, 'merged')
})
