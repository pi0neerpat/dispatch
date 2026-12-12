import { constants } from 'node:fs'
import { access, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { transform } from 'esbuild'
import { Router } from 'express'
import shellQuote from 'shell-quote'
import { cwfEnv, failure, httpError, route, run } from './process.js'

const names = new Set(['alerts', 'spent', 'agents', 'cfw', 'proof'])
const within = (root, file) => {
  const rel = relative(root, file)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

async function trustedFile(config, path, mode = constants.R_OK) {
  try {
    if (isAbsolute(path)) {
      const file = await realpath(path)
      const roots = await Promise.all([config.widgetDir, config.vibeOverlayDir].map((root) => realpath(root).catch(() => null)))
      if (roots.some((root) => root && within(root, file)) && (await stat(file)).isFile()) {
        await access(file, mode)
        return file
      }
    }
  } catch { /* Missing/unreadable paths are not authorized either. */ }
  throw httpError(403, 'Widget path not authorized')
}

export function widgetRunner(config) {
  const cache = new Map()
  return async (command) => {
    if (typeof command !== 'string' || !command.trim() || command.length > 4096) throw httpError(400, 'Invalid widget command')
    const [binary, ...args] = shellQuote.parse(command, { HOME: homedir() })
    if (typeof binary !== 'string' || args.some((arg) => typeof arg !== 'string')) throw httpError(403, 'Shell syntax is not allowed')
    // The OS interpreter is the only executable exception: its isolated script must be trusted.
    const python = binary === '/usr/bin/python3'
    const executable = python ? binary : await trustedFile(config, binary, constants.X_OK)
    if (python) {
      if (args[0] !== '-I' || !args[1]) throw httpError(403, 'Python requires an isolated widget script')
      args[1] = await trustedFile(config, args[1])
    }
    const key = JSON.stringify([executable, ...args])
    const existing = cache.get(key)
    if (existing && (!existing.expires || existing.expires > Date.now())) return existing.result
    if (cache.size >= 128) {
      for (const [key, entry] of cache) if (entry.expires <= Date.now()) cache.delete(key)
      if (cache.size >= 128 && !existing) throw httpError(429, 'Too many widget commands')
    }
    const entry = { expires: 0 }
    entry.result = run(executable, args, { env: cwfEnv(config) })
      .then(({ stdout }) => ({ output: stdout, error: null }), (error) => ({ output: error.stdout || '', error: failure(error) }))
      .finally(() => { entry.expires = Date.now() + 2000 })
    cache.set(key, entry)
    return entry.result
  }
}

export async function receiptsTimingAverages(config, execute) {
  let features
  try {
    const collector = resolve(config.widgetDir, 'proof.widget/collect.py')
    const { output, error } = await execute(shellQuote.quote(['/usr/bin/python3', '-I', collector]))
    if (!error) features = JSON.parse(output)?.features
  } catch { /* Receipts is optional. */ }
  const meanSeconds = (field) => {
    const hours = Array.isArray(features) ? features.map((feature) => feature?.[field])
      .filter((value) => Number.isFinite(value) && value >= 0) : []
    return hours.length ? 3600 * (hours.reduce((sum, value) => sum + value, 0) / hours.length) : null
  }
  return { averageWallSeconds: meanSeconds('wall_h'), averageAgentSeconds: meanSeconds('active_h') }
}

export function router(config, execute = widgetRunner(config)) {
  return Router()
    .get('/widgets/shim.js', (_req, res) => res.type('js').send('export const { React, css, run } = globalThis.dispatchWidgetShim;'))
    .get('/widgets/:name.js', route(async (req, res) => {
      if (!names.has(req.params.name)) throw httpError(404, 'Widget not found')
      const path = resolve(config.widgetDir, `${req.params.name}.widget/index.jsx`)
      let source
      try { source = await readFile(await trustedFile(config, path), 'utf8') }
      catch (error) { if (error.status === 403) throw httpError(404, 'Widget not configured'); throw error }
      const { code } = await transform(source, {
        loader: 'jsx', jsxFactory: '__dispatchReact.createElement', jsxFragment: '__dispatchReact.Fragment',
        banner: 'import { React as __dispatchReact } from "/api/widgets/shim.js";',
      })
      res.set('Cache-Control', 'no-store').type('js').send(code.replace(/from "uebersicht"/g, 'from "/api/widgets/shim.js"'))
    }))
    .post('/widgets/run', route(async (req, res) => res.json(await execute(req.body?.command))))
}
