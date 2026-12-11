import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { taskState } from '../src/overseer/taskState.js'
import { transcribeAudio } from './overseerTranscribe.js'
import { fake, fixture, serveTest } from './test-fixture.mjs'

test('Overseer snapshot uses the cwf collector and preserves task inks', async (t) => {
  const config = fixture(t)
  const archived = await serveTest(t, config, { readSnapshot: () => JSON.parse(readFileSync(new URL('./fixtures/overseer-snapshot.json', import.meta.url), 'utf8')) })
  const { tasks, agentActive, inspecting } = await archived.request('/overseer/snapshot')
  assert.equal(tasks.length, 10)
  assert.equal(agentActive, false)
  assert.deepEqual(inspecting, [])
  assert.deepEqual(tasks.map((task) => taskState(task, new Set()).ink).sort(),
    ['attention', 'attention', 'done', 'done', 'done', 'sre', 'sre', 'working', 'working', 'working'])
  assert.equal(taskState(tasks[0], new Set([tasks[0].key])).ink, 'inspecting')
  assert.equal(taskState({ ...tasks[2], needs: { level: 'alert' } }, new Set()).ink, 'attention')
  assert.equal(taskState(tasks.find((task) => task.step === 'verify'), new Set()).phase, 1)
  assert.equal(taskState({ state: 'active', step: 'sre_gate', dots: [
    { state: 'verify', cls: 'verifying' }, { state: 'sre_gate', cls: 'sre' },
  ] }, new Set()).phase, 1)
  assert.equal(taskState({ ...tasks[2], state: 'active', step: 'sre' }, new Set()).ink, 'sre')
  assert.equal(taskState({ ...tasks[2], state: 'terminal', outcome: 'completed' }, new Set()).ink, 'done')

  const live = await serveTest(t, config, { readSnapshot: () => ({ tasks: [], cleared: [] }) })
  assert.deepEqual(await live.request('/overseer/snapshot'), { tasks: [], cleared: [], agentActive: false, inspecting: [] })
  const offline = await serveTest(t, config, { readSnapshot: () => { throw new Error('Collector missing') } })
  assert.deepEqual(await offline.request('/overseer/snapshot', 'GET', undefined, 503), { error: 'cwf snapshot unavailable' })
})

test('chat streams activity, rejects concurrent turns and resumes only the originating tab', async (t) => {
  const config = fixture(t)
  const clone = join(config.cwfStateRoot, 'overseer', 'clone')
  await mkdir(clone, { recursive: true })
  const release = join(clone, 'release')
  fake(config.claudeBin, `
    const args = process.argv.slice(2)
    const send = (event) => console.log(JSON.stringify(event))
    if (!args.includes('--dangerously-skip-permissions') || !process.env.CLAUDE_CONFIG_DIR.endsWith('/.claude-overseer') ||
      process.cwd() !== ${JSON.stringify(clone)}) process.exit(2)
    send({ type: 'system', subtype: 'init', session_id: 'test-session' })
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', input: {
      path: '/workflows/pi0neerpat__scribular-tauri/ui-polish-w7b/task.json', command: 'ui-polish-w7a-other' }
    }] } })
    const complete = () => {
      send({ type: 'stream_event', event: { type: 'content_block_delta', delta: {
        type: 'text_delta', text: args.includes('--resume') ? args[args.indexOf('--resume') + 1] : 'fresh' } } })
      process.stdout.write(JSON.stringify({ type: 'result', is_error: false }))
    }
    const poll = setInterval(() => {
      if (!fs.existsSync(${JSON.stringify(release)})) return
      clearInterval(poll)
      complete()
    }, 15)
  `)
  const app = await serveTest(t, config, { timeout: 20_000,
    readSnapshot: () => JSON.parse(readFileSync(new URL('./fixtures/overseer-snapshot.json', import.meta.url), 'utf8')) })
  const tab = '11111111-1111-1111-1111-111111111111'
  const send = (tab) => fetch(app.url + '/overseer/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'check', tab }),
  })
  assert.match(await app.request('/overseer/chat', 'POST', { message: '  ' }, 400).then(({ error }) => error), /Enter a message/)
  const first = await send(tab)
  assert.equal(first.status, 200)
  assert.match(first.headers.get('content-type'), /text\/event-stream/)
  const key = 'pi0neerpat__scribular-tauri/ui-polish-w7b'
  const activity = JSON.stringify({ type: 'activity', agentActive: true, inspecting: [key] })
  const stream = first.body.pipeThrough(new TextDecoderStream()).getReader()
  let output = ''
  try {
    while (!output.includes(activity)) {
      const { done, value } = await stream.read()
      assert.equal(done, false, output)
      output += value
    }
    const view = await app.request('/overseer/snapshot')
    assert.equal(view.agentActive, true)
    assert.deepEqual(view.inspecting, [key])
    await app.request('/overseer/chat', 'POST', { message: 'another' }, 409)
  } finally {
    await writeFile(release, '')
  }
  while (true) {
    const { done, value } = await stream.read()
    if (done) break
    output += value
  }
  assert.match(output, /"text":"fresh"/)
  assert.match(output, /turn_done/)
  const idle = await app.request('/overseer/snapshot')
  assert.equal(idle.agentActive, false)
  assert.deepEqual(idle.inspecting, [])
  assert.match(await (await send(tab)).text(), /"text":"test-session"/)
  assert.match(await (await send('22222222-2222-2222-2222-222222222222')).text(), /"text":"fresh"/)
})

test('Codex chat resumes its own thread and rejects unknown agents', async (t) => {
  const config = fixture(t)
  await mkdir(join(config.cwfStateRoot, 'overseer', 'clone'), { recursive: true })
  const log = join(config.root, 'codex-runs')
  config.codexHome = join(config.root, 'codex-home')
  fake(config.claudeBin, `
    const args = process.argv.slice(2)
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-session' }))
    console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: {
      type: 'text_delta', text: args.includes('--resume') ? args[args.indexOf('--resume') + 1] : 'fresh' } } }))
    console.log(JSON.stringify({ type: 'result', is_error: false }))
  `)
  fake(config.codexBin, `
    const args = process.argv.slice(2)
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), codexHome: process.env.CODEX_HOME }) + '\\n')
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'codex-thread' }))
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: args.includes('resume') ? 'resumed' : 'fresh' } }))
    console.log(JSON.stringify({ type: 'turn.completed' }))
  `)
  const app = await serveTest(t, config, { readSnapshot: () => ({ tasks: [] }) })
  const tab = '11111111-1111-1111-1111-111111111111'
  const send = (agent, message) => app.request('/overseer/chat', 'POST', { agent, message, tab })
  await app.request('/overseer/chat', 'POST', { agent: 'gemini', message: 'check' }, 400)
  assert.match(await send('claude', 'first'), /"text":"fresh"/)
  assert.match(await send('codex', '-first'), /"text":"fresh"/)
  assert.match(await send('claude', 'second'), /"text":"claude-session"/)
  assert.match(await send('codex', 'second'), /"text":"resumed"/)
  const runs = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse)
  assert.equal(runs[0].args.at(-2), '--')
  assert.equal(runs[0].args.at(-1), '-first')
  assert.ok(runs[0].args.includes('--dangerously-bypass-approvals-and-sandbox'))
  assert.ok(runs[1].args.includes('codex-thread'))
  assert.equal(runs[0].codexHome, config.codexHome)
  assert.equal(runs[0].cwd, join(config.cwfStateRoot, 'overseer', 'clone'))
})

test('transcribe accepts only audio and cleans the shared scratch after a Whisper job', async (t) => {
  const config = fixture(t)
  const media = join(config.root, '.host-media')
  const configPath = join(media, 'client.json')
  await mkdir(media)
  fake(config.cwfBin, `
    const args = process.argv.slice(2)
    if (args[args.indexOf('-ac') + 1] !== '1' || args[args.indexOf('-ar') + 1] !== '16000') process.exit(1)
    fs.copyFileSync(args[args.indexOf('-i') + 1], args.at(-1))
  `)
  let output
  let polls = 0
  const host = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer fixture') { res.writeHead(401).end(); return }
    if (req.method === 'POST' && req.url === '/jobs') {
      let body = ''
      for await (const chunk of req) body += chunk
      const { argv } = JSON.parse(body)
      const [, model, , wav, txt, , prefix] = argv
      if (model !== 'ggml-small.en.bin' || !wav.startsWith('/VMShare/.host-media/') || txt !== '--output-txt') {
        res.writeHead(400).end()
        return
      }
      output = join(media, basename(join(prefix, '..')), basename(prefix) + '.txt')
      res.writeHead(202).end(JSON.stringify({ id: 'fixture' }))
    } else if (req.url === '/jobs/fixture') {
      if (polls++ === 0) { res.end(JSON.stringify({ status: 'running' })); return }
      await writeFile(output, '  Editable transcript\n')
      res.end(JSON.stringify({ status: 'done', result: { exit_code: 0 } }))
    } else res.writeHead(404).end()
  })
  host.listen(0, '127.0.0.1')
  t.after(() => new Promise((resolve) => host.close(resolve)))
  await once(host, 'listening')
  await writeFile(configPath, JSON.stringify({ token: 'fixture', vm_prefix: '/VMShare',
    whisper_url: `http://127.0.0.1:${host.address().port}` }))
  const app = await serveTest(t, config, { transcribe: (audio) => transcribeAudio(audio, { configPath, ffmpeg: config.cwfBin }) })
  await app.request('/overseer/transcribe', 'POST', {}, 415)
  const send = (body, origin) => fetch(app.url + '/overseer/transcribe', {
    method: 'POST', headers: { 'Content-Type': 'audio/webm;codecs=opus', ...(origin ? { Origin: origin } : {}) }, body,
  })
  assert.equal((await send('audio', 'http://example.test')).status, 403)
  const response = await send('audio')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { text: 'Editable transcript' })
  assert.deepEqual(await readdir(media), ['client.json'])
})
