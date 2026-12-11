import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fake, fixture, serveTest, sse, waitFor } from './test-fixture.mjs'

// Each fake logs its argv/cwd/env, then edits SPEC_FILE (taken from the prompt) and streams NDJSON.
const common = (log) => `const args = process.argv.slice(2);
const spec = /SPEC_FILE: (.*)/.exec(args.join('\\n'))[1];
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), codexHome: process.env.CODEX_HOME ?? null }) + '\\n');
const out = (value) => console.log(JSON.stringify(value));
const edit = () => fs.writeFileSync(spec, (fs.existsSync(spec) ? fs.readFileSync(spec, 'utf8') : '# Spec\\n') + '- turn\\n');`

const providers = {
  claude: (log) => `${common(log)}
out({ type: 'system', subtype: 'init', session_id: 'claude-session' });
out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Considering' } } });
out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Writing ' } } });
out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'the spec.' } } });
out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Writing the spec.' }, { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: spec } }] } });
edit();
out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } });
setTimeout(() => out({ type: 'result', subtype: 'success', is_error: false, result: 'Writing the spec.' }), 250);`,
  codex: (log) => `${common(log)}
out({ type: 'thread.started', thread_id: 'codex-thread' });
out({ type: 'turn.started' });
out({ type: 'item.completed', item: { id: 'r1', type: 'reasoning', text: 'Considering' } });
out({ type: 'item.started', item: { id: 'f1', type: 'file_change', changes: [{ path: spec, kind: 'update' }], status: 'in_progress' } });
edit();
out({ type: 'item.completed', item: { id: 'f1', type: 'file_change', changes: [{ path: spec, kind: 'update' }], status: 'completed' } });
out({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Writing the spec.' } });
setTimeout(() => out({ type: 'turn.completed', usage: {} }), 250);`,
  gemini: (log) => `${common(log)}
out({ type: 'init', session_id: 'gemini-session', model: 'fake' });
out({ type: 'message', role: 'user', content: 'ignored' });
out({ type: 'message', role: 'assistant', content: 'Writing the spec.', delta: true });
out({ type: 'tool_use', tool_name: 'write_file', tool_id: 'w1', parameters: { file_path: spec } });
edit();
out({ type: 'tool_result', tool_id: 'w1', status: 'success', output: 'ok' });
setTimeout(() => out({ type: 'result', status: 'success', stats: {} }), 250);`,
}

async function specDraft(t, config, options) {
  const server = await serveTest(t, config, options)
  const { slug } = await server.request('/drafts', 'POST', { idea: 'Plan the launch' }, 201)
  await server.request(`/drafts/${slug}`, 'PATCH', { mode: 'spec-first', repo: 'fixture' })
  return { ...server, slug, base: `/drafts/${slug}`, events: await sse(t, `${server.url}/drafts/${slug}/events`) }
}
const turnEnded = (events, count = 1) => events.filter(({ type }) => type === 'turn_done' || type === 'turn_error').length >= count

for (const agent of ['claude', 'codex', 'gemini']) {
  test(`${agent}: NDJSON normalization, session resume, spec_updated and checkpoints`, async (t) => {
    const config = fixture(t)
    const log = join(config.root, `${agent}-runs`)
    fake(config[`${agent}Bin`], providers[agent](log))
    if (agent === 'codex') config.codexHome = join(config.root, 'codex-home')
    const { request, drafts, slug, base, events } = await specDraft(t, config)
    const specFile = drafts.path(slug, 'spec.md')
    const specDir = drafts.path(slug, '')
    await request(`${base}/chat`, 'POST', { text: 'Start' }, 400)
    assert.equal((await request(`${base}/chat`, 'POST', { agent, text: 'Start', quotes: [{ quote: 'Plan' }] }, 202)).stage, 'drafting')
    await request(`${base}/chat`, 'POST', { text: 'Again' }, 409)
    await waitFor(() => turnEnded(events))
    const types = events.map(({ type }) => type)
    for (const type of ['message_delta', ...(agent === 'gemini' ? [] : ['reasoning_delta']), 'tool_call', 'tool_result', 'spec_updated', 'turn_done']) assert.ok(types.includes(type), `${type} in ${types}`)
    assert.equal(events.filter(({ type }) => type === 'message_delta').map(({ text }) => text).join(''), 'Writing the spec.')
    assert.equal(events.findLast(({ type }) => type === 'spec_updated').content, '# Spec\n- turn\n')
    assert.equal(drafts.get(slug).stage, 'review')
    assert.equal(drafts.get(slug).agent, agent)
    assert.deepEqual(drafts.versions(slug), [1])
    assert.equal(JSON.parse(drafts.read(slug, 'session.json')).sessionId, `${agent}-session`.replace('codex-session', 'codex-thread'))
    const chat = await request(`${base}/chat`)
    assert.equal(chat.agent, agent)
    assert.equal(chat.running, false)
    assert.deepEqual(chat.messages.map(({ role }) => role), ['user', 'assistant'])
    assert.deepEqual(chat.messages[0].parts, [{ type: 'quote', text: 'Plan' }, { type: 'text', text: 'Start' }])
    const toolCall = chat.messages[1].parts.find(({ type }) => type === 'tool-call')
    assert.equal(toolCall.result, agent === 'codex' ? 'completed' : 'ok')
    assert.ok(chat.messages[1].parts.some(({ type, text }) => type === 'text' && text === 'Writing the spec.'))

    await request(`${base}/chat`, 'POST', { agent: agent === 'claude' ? 'gemini' : 'claude', text: 'Switch' }, 409)
    await request(`${base}/chat`, 'POST', { text: 'More detail' }, 202)
    await waitFor(() => turnEnded(events, 2))
    assert.deepEqual(drafts.versions(slug), [2, 1])
    assert.equal(drafts.read(slug, 'spec-v2.md'), '# Spec\n- turn\n- turn\n')
    assert.equal((await request(`${base}/chat`)).messages.length, 4)

    const [first, second] = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse)
    assert.match(first.args.join('\n'), /> Plan\n\nStart/)
    if (agent === 'claude') {
      const repo = config.repos[0].path
      assert.equal(first.cwd, repo)
      assert.deepEqual(first.args.slice(0, 5), ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'])
      assert.ok(first.args.includes(`Edit(/${repo}/**)`) && first.args.includes(`Write(/${repo}/**)`))
      assert.equal(first.args.at(-2), '--')
      assert.ok(!first.args.includes('--resume'))
      assert.deepEqual(second.args.slice(-4, -2), ['--resume', 'claude-session'])
    }
    if (agent === 'codex') {
      assert.equal(first.cwd, specDir)
      assert.equal(first.codexHome, config.codexHome)
      assert.deepEqual(first.args.slice(0, 7), ['exec', '--json', '-s', 'workspace-write', '--skip-git-repo-check', '-C', specDir])
      assert.deepEqual(second.args.slice(0, 7), ['exec', 'resume', '--json', '--skip-git-repo-check', '-c', 'sandbox_mode="workspace-write"', 'codex-thread'])
    }
    if (agent === 'gemini') {
      assert.equal(first.cwd, specDir)
      const policy = join(specDir, '.gemini-policy.toml')
      assert.deepEqual(first.args.slice(2), ['-o', 'stream-json', '--approval-mode', 'plan', '--include-directories', config.repos[0].path, '--policy', policy])
      assert.deepEqual(second.args.slice(-2), ['-r', 'gemini-session'])
      const pattern = JSON.parse(/argsPattern = (.*)/.exec(readFileSync(policy, 'utf8'))[1])
      assert.ok(new RegExp(pattern).test(JSON.stringify({ file_path: specFile })))
      assert.ok(!new RegExp(pattern).test(JSON.stringify({ file_path: join(config.repos[0].path, 'x.md') })))
    }
  })
}

test('PUT /spec is locked mid-turn; cancel unlocks; reset keeps spec.md and checkpoints', async (t) => {
  const config = fixture(t)
  fake(config.claudeBin, `if (process.argv.includes('haiku')) process.exit(0);
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }));
    console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Thinking it over' } } }));
    setTimeout(() => {}, 30000);`)
  const { request, drafts, slug, base, events } = await specDraft(t, config)
  await request(`${base}/spec`, 'PUT', { content: '# Mine\n' })
  drafts.write(slug, 'spec-v1.md', '# Mine\n')
  assert.deepEqual(await request(`${base}/spec`), { content: '# Mine\n', versions: [1] })
  await request(`${base}/chat`, 'POST', { agent: 'claude', text: 'Go' }, 202)
  await waitFor(() => events.some(({ type }) => type === 'message_delta'))
  assert.equal((await request(`${base}/chat`)).running, true)
  assert.deepEqual((await request(`${base}/chat`)).messages[1].parts, [{ type: 'text', text: 'Thinking it over' }])
  await request(`${base}/spec`, 'PUT', { content: '# Blocked\n' }, 409)
  await request(`${base}/chat/cancel`, 'POST', {})
  await waitFor(() => turnEnded(events))
  assert.equal(events.at(-1).type, 'turn_done')
  assert.equal(drafts.get(slug).stage, 'review')
  await request(`${base}/chat/cancel`, 'POST', {}, 409)
  await request(`${base}/spec`, 'PUT', { content: '# Edited\n' })
  await waitFor(() => events.some(({ type, content }) => type === 'spec_updated' && content === '# Edited\n'))
  assert.equal((await request(`${base}/chat`)).messages.length, 2)

  const reset = await request(`${base}/chat/reset`, 'POST', {})
  assert.equal(reset.agent, null)
  assert.deepEqual(await request(`${base}/chat`), { agent: null, running: false, messages: [] })
  assert.ok(!existsSync(drafts.path(slug, 'session.json')) && !existsSync(drafts.path(slug, 'chat.jsonl')))
  assert.equal(drafts.read(slug, 'spec.md'), '# Edited\n')
  assert.deepEqual(drafts.versions(slug), [1])
  await request(`${base}/chat`, 'POST', { agent: 'codex', text: 'Other agent' }, 400)
})

test('non-JSON output and failed turns surface as turn_error and persist in chat', async (t) => {
  const config = fixture(t)
  fake(config.geminiBin, `console.log('Please sign in at https://accounts.example to continue'); process.exit(1)`)
  fake(config.codexBin, `console.log(JSON.stringify({ type: 'thread.started', thread_id: 'x' })); console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'Quota exceeded' } }))`)
  const { request, drafts, slug, base, events } = await specDraft(t, config)
  await request(`${base}/chat`, 'POST', { agent: 'gemini', text: 'Hi' }, 202)
  await waitFor(() => turnEnded(events))
  assert.match(events.at(-1).error, /Please sign in/)
  assert.equal(events.at(-1).type, 'turn_error')
  assert.equal(drafts.get(slug).stage, 'idea')
  assert.match((await request(`${base}/chat`)).messages[1].error, /Please sign in/)
  await request(`${base}/chat/reset`, 'POST', {})
  await request(`${base}/chat`, 'POST', { agent: 'codex', text: 'Hi' }, 202)
  await waitFor(() => turnEnded(events, 2))
  assert.equal(events.at(-1).error, 'Quota exceeded')
})

test('chat requires spec-first, a repo and an available agent; recovery restores stale drafting cards', async (t) => {
  const config = fixture(t)
  let stale, empty
  const { request, drafts } = await serveTest(t, config, {}, (drafts) => {
    stale = drafts.create('Stale with spec')
    empty = drafts.create('Stale without spec')
    drafts.write(stale.slug, 'spec.md', '# Kept\n')
    for (const draft of [stale, empty]) drafts.update(draft.slug, { stage: 'drafting', mode: 'spec-first', repo: 'fixture' })
  })
  assert.equal(drafts.get(stale.slug).stage, 'review')
  assert.equal(drafts.get(empty.slug).stage, 'idea')
  const { slug } = await request('/drafts', 'POST', { idea: 'Direct idea' }, 201)
  await request(`/drafts/${slug}/chat`, 'POST', { agent: 'claude', text: 'Hi' }, 400)
  await request(`/drafts/${slug}/spec`, 'PUT', { content: 'x' }, 409)
  writeFileSync(config.claudeBin, 'not executable', { mode: 0o600 })
  await request(`/drafts/${empty.slug}/chat`, 'POST', { agent: 'claude', text: 'Hi' }, 400)
  await request(`/drafts/${empty.slug}/chat`, 'POST', { agent: 'other', text: 'Hi' }, 400)
  const { agents } = await request('/config')
  assert.deepEqual(agents.map(({ id, available }) => [id, available]), [['claude', false], ['codex', false], ['gemini', false]])
})
