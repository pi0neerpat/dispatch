import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import express from 'express'
import { loadConfig, router as configRoutes } from './server/config.js'
import { snapshot, router as cwfRoutes } from './server/cwf.js'
import { store } from './server/drafts.js'
import { dispatcher } from './server/dispatch.js'
import { router as inboxRoutes } from './server/inbox.js'
import { router as overseerRoutes } from './server/overseer.js'
import { router as overseerTaskRoutes } from './server/overseerTasks.js'
import { scheduler } from './server/scheduler.js'
import { specChat } from './server/specChat.js'
import { router as stagingRoutes } from './server/staging.js'
import { generateTitle } from './server/titles.js'
import { router as widgetRoutes, widgetRunner } from './server/widgets.js'

export function createApp(config, options = {}) {
  const app = express()
  const drafts = store(config.stagingDir, options.now)
  let snapshotResult
  let snapshotExpiresAt = 0
  let snapshotInFlight
  const readSnapshot = options.readSnapshot ?? (() => {
    if (snapshotResult && Date.now() < snapshotExpiresAt) return Promise.resolve(snapshotResult)
    if (!snapshotInFlight) {
      snapshotInFlight = snapshot(config).then((result) => {
        snapshotResult = result
        snapshotExpiresAt = Date.now() + 1000
        return result
      }).finally(() => { snapshotInFlight = undefined })
    }
    return snapshotInFlight
  })
  const { dispatch, recover } = dispatcher(config, drafts, readSnapshot, options.now)
  const schedule = scheduler(drafts, dispatch, options.now)
  const dist = resolve(options.dist ?? fileURLToPath(new URL('./dist/', import.meta.url)))
  const executeWidget = widgetRunner(config)
  let startup
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.get('host') || '')) return res.sendStatus(403)
    res.set('X-Content-Type-Options', 'nosniff').set('Cross-Origin-Resource-Policy', 'same-origin')
    if (req.get('sec-fetch-site') === 'cross-site' || (req.get('origin') && req.get('origin') !== `http://${req.get('host')}`)) return res.sendStatus(403)
    next()
  })
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      const audio = req.method === 'POST' && /^\/overseer\/transcribe\/?$/i.test(req.path)
      if (!req.is(audio ? 'audio/*' : 'application/json')) return res.sendStatus(415)
    }
    if (startup) return startup.then(() => next(), next)
    next()
  }, express.json({ limit: '256kb' }))
  app.use('/api', configRoutes(config), cwfRoutes(config, readSnapshot), inboxRoutes(config), widgetRoutes(config, executeWidget),
    overseerRoutes(config, readSnapshot, options), overseerTaskRoutes(config, executeWidget),
    stagingRoutes(config, drafts, (draft) => generateTitle(config, drafts, draft), specChat(config, drafts, options), dispatch))
  app.use('/api', (_req, res) => res.sendStatus(404))
  app.use(express.static(dist))
  app.get('*', (_req, res) => res.sendFile(resolve(dist, 'index.html')))
  app.use((error, _req, res, _next) => {
    if (!error.status || error.status >= 500) console.error(error)
    const status = error.status || 500
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : error.message })
  })
  return { app, drafts, schedule, initialize() {
    startup ??= recover().then(() => { void schedule.tick().catch(console.error) })
    return startup
  } }
}

export function serve(config = loadConfig(undefined, process.env.DISPATCH_CONFIG_LOCAL)) {
  const runtime = createApp(config)
  const server = runtime.app.listen(config.port, '127.0.0.1', () => {
    runtime.initialize().then(() => {
      const timer = runtime.schedule.start()
      server.once('close', () => clearInterval(timer))
      console.log(`Dispatch: http://127.0.0.1:${config.port}`)
    }).catch((error) => { console.error(error); process.exitCode = 1; server.close() })
  })
  return server
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) serve()
