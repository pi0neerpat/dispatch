import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test as base } from '@playwright/test'
import { loadConfig } from '../server/config.js'
import { createApp } from '../server.js'
import { fake, fixture } from '../server/test-fixture.mjs'

export { expect } from '@playwright/test'

export const test = base.extend({
  dispatch: async ({}, use) => {
    const cleanup = []
    const paths = fixture({ after: (fn) => cleanup.push(fn) })
    const snapshot = join(paths.root, 'snapshot.json')
    const inboxKey = 'dispatch-e2e-inbox-key'
    let inboxItems = []
    const writes = []
    const inboxServer = createServer(async (req, res) => {
      if (req.headers['x-cwf-key'] !== inboxKey) { res.writeHead(403).end('{}'); return }
      res.setHeader('content-type', 'application/json')
      if (req.url === '/api/items' && req.method === 'GET') { res.end(JSON.stringify({ items: inboxItems })); return }
      if (req.method === 'POST' && ['/api/decide', '/api/feedback'].includes(req.url)) {
        let body = ''
        for await (const chunk of req) body += chunk
        writes.push({ url: req.url, body: JSON.parse(body) })
        res.end('{"result":"sent"}')
        return
      }
      res.writeHead(404).end('{}')
    })
    inboxServer.listen(0, '127.0.0.1')
    await once(inboxServer, 'listening')
    paths.inboxPort = inboxServer.address().port
    cleanup.push(() => new Promise((resolve) => inboxServer.close(resolve)))
    const overlay = join(paths.vibeOverlayDir, 'cwf')
    const local = join(paths.root, 'config.local.json')
    const base = join(paths.root, 'config.json')
    mkdirSync(overlay)
    writeFileSync(base, '{}')
    writeFileSync(local, JSON.stringify(paths))
    writeFileSync(snapshot, '{"tasks":[]}')
    writeFileSync(join(overlay, 'cfw_collect.py'), `print(open(${JSON.stringify(snapshot)}).read())\n`)
    fake(paths.claudeBin, `
      if (process.argv.includes('haiku')) process.exit(0)
      const prompt = process.argv.at(-1)
      const [, specFile] = prompt.match(/^SPEC_FILE: (.+)$/m)
      setTimeout(() => {
        fs.writeFileSync(specFile, prompt.includes('review feedback') ? '# Revised Draft' :
          '# First Draft\\n\\nKeep the launch plan in scope.')
        console.log(JSON.stringify({ type: 'result', is_error: false }))
      }, 1100)
    `)
    fake(paths.cwfBin, `
      const args = process.argv.slice(2);
      if (args[0] === 'init' && args.includes('--reviewer') && args.includes('--start')) process.exit(0)
      process.exit(1)
    `)
    const { app, initialize } = createApp(loadConfig(paths.root, local))
    const server = app.listen(0, '127.0.0.1')
    cleanup.push(() => new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    }))
    await once(server, 'listening')
    await initialize()
    const url = `http://127.0.0.1:${server.address().port}`
    try {
      await use({ ...paths, url, setSnapshot: (tasks, cleared = []) => writeFileSync(snapshot, JSON.stringify({ tasks, cleared })),
        setTaskUsage: (repo, task, session, usage) => {
          const results = join(paths.cwfStateRoot, 'workflows', repo, task, 'results')
          mkdirSync(results, { recursive: true })
          writeFileSync(join(results, `${session}.json`), JSON.stringify({ session_id: session, ...usage }))
        },
        setInbox: (items) => {
          writeFileSync(join(paths.cwfStateRoot, 'workflows', 'inbox-key'), inboxKey)
          inboxItems = items
          return { writes }
        } })
    } finally {
      for (const fn of cleanup.reverse()) await fn()
    }
  },
})
