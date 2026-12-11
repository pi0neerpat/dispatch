import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createApp } from '../server.js'

export function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'dispatch-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const config = { root, stagingDir: join(root, 'staging'), widgetDir: join(root, 'widgets'), vibeOverlayDir: join(root, 'overlay'),
    cwfStateRoot: join(root, 'state'), cwfShareRoot: join(root, 'share'), clearedFile: join(root, 'cleared.json'), inboxPort: 7788, organismPort: 8777, cwfBin: join(root, 'cwf'), claudeBin: join(root, 'claude'), codexBin: join(root, 'codex'), geminiBin: join(root, 'gemini'),
    repos: [{ name: 'fixture', path: join(root, 'repo with space'), cwfInit: ['--part', 'first'] }] }
  for (const dir of [config.widgetDir, config.vibeOverlayDir, config.repos[0].path, join(config.cwfStateRoot, 'workflows'), join(config.cwfShareRoot, 'releases')]) mkdirSync(dir, { recursive: true })
  return config
}

export function fake(bin, body) {
  writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} --input-type=commonjs - "$@" <<'DISPATCH_FAKE'\nconst fs = require('node:fs');\n${body}\nDISPATCH_FAKE\n`, { mode: 0o700 })
}

export async function serveTest(t, config, options, seed = () => {}) {
  const runtime = createApp(config, options)
  seed(runtime.drafts)
  const server = runtime.app.listen(0, '127.0.0.1')
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }))
  await once(server, 'listening')
  await runtime.initialize()
  const url = `http://127.0.0.1:${server.address().port}/api`
  return { ...runtime, url, async request(path, method = 'GET', body, status = 200) {
    const response = await fetch(`${url}${path}`, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    const result = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text()
    assert.equal(response.status, status, JSON.stringify(result))
    return result
  } }
}

// Collects parsed SSE `data:` events into an array until the test ends.
export async function sse(t, url) {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const response = await fetch(url, { signal: controller.signal })
  assert.equal(response.status, 200)
  const events = []
  void (async () => {
    const decoder = new TextDecoder()
    let buffer = ''
    for await (const chunk of response.body) {
      const blocks = (buffer + decoder.decode(chunk, { stream: true })).split('\n\n')
      buffer = blocks.pop()
      for (const block of blocks) if (block.startsWith('data: ')) events.push(JSON.parse(block.slice(6)))
    }
  })().catch(() => {})
  return events
}

export async function waitFor(check) {
  const until = Date.now() + 5000
  while (Date.now() < until) {
    const result = check()
    if (result) return result
    await setTimeout(15)
  }
  assert.fail('Timed out waiting for the expected state')
}
