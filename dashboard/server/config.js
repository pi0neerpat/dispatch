import { accessSync, constants, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Router } from 'express'

export const projectRoot = fileURLToPath(new URL('../../', import.meta.url))
export const expandHome = (path) => path === '~' || path.startsWith('~/') ? homedir() + path.slice(1) : path

function read(path, optional = false) {
  try { return JSON.parse(readFileSync(path, 'utf8')) }
  catch (error) { if (optional && error.code === 'ENOENT') return {}; throw error }
}

export function loadConfig(root = projectRoot, localFile = resolve(root, 'config.local.json')) {
  const raw = { ...read(resolve(root, 'config.json')), ...read(localFile, true) }
  const path = (value) => resolve(root, expandHome(value))
  const binary = (name, fallback) => {
    const value = expandHome(raw[name] ?? fallback)
    if (!isAbsolute(value)) throw new Error(`${name} must be absolute`)
    return value
  }
  const port = (value) => {
    if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Invalid port')
    return value
  }
  const names = new Set()
  return {
    root,
    repos: (raw.repos ?? []).map(({ name, path: checkout, color, cwfInit }) => {
      if (typeof name !== 'string' || !name || names.has(name) || typeof checkout !== 'string' || !checkout ||
          (cwfInit !== undefined && (!Array.isArray(cwfInit) || cwfInit.some((arg) => typeof arg !== 'string')))) {
        throw new Error('Invalid repo configuration')
      }
      names.add(name)
      return { name, path: path(checkout), color, cwfInit }
    }),
    widgetDir: path(raw.widgetDir ?? '~/Library/Application Support/Übersicht/widgets'),
    vibeOverlayDir: path(raw.vibeOverlayDir ?? 'vibe-overlay'),
    cwfBin: binary('cwfBin', '~/.local/bin/cwf'),
    claudeBin: binary('claudeBin', '~/.local/bin/claude'),
    codexBin: binary('codexBin', '/opt/homebrew/bin/codex'),
    geminiBin: binary('geminiBin', '/opt/homebrew/bin/gemini'),
    codexHome: raw.codexHome ? path(raw.codexHome) : null,
    cwfStateRoot: path(raw.cwfStateRoot ?? '~/.local/state/clauffice'),
    cwfShareRoot: path(raw.cwfShareRoot ?? '~/.local/share/clauffice'),
    clearedFile: path(raw.clearedFile ?? '~/.local/state/cfw-widget/cleared.json'),
    overseer: { live: raw.overseer?.live === true },
    stagingDir: path(raw.stagingDir ?? 'staging'),
    inboxPort: port(raw.inboxPort ?? 7788),
    organismPort: port(raw.organismPort ?? 8777),
    port: port(raw.port ?? 3747),
  }
}

const executable = (file) => { try { accessSync(file, constants.X_OK); return true } catch { return false } }
export const agents = (config) => [['claude', 'Claude'], ['codex', 'Codex'], ['gemini', 'Gemini']]
  .map(([id, label]) => ({ id, label, available: !!config[`${id}Bin`] && executable(config[`${id}Bin`]) }))

export function router(config) {
  return Router().get('/config', (_req, res) => res.json({
    repos: config.repos.map(({ name, color }) => ({ name, color })),
    agents: agents(config),
    organismUrl: `http://127.0.0.1:${config.organismPort}/`,
  }))
}
