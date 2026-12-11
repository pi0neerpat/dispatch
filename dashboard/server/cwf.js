import { Router } from 'express'
import { resolve } from 'node:path'
import { readSreOverview, readSystem, readTaskDetail } from './observability.js'
import { cwfEnv, route, run } from './process.js'

async function runJson(config, args) {
  try {
    const result = JSON.parse((await run(config.cwfBin, args, { env: cwfEnv(config) })).stdout)
    return result && typeof result === 'object' && !Array.isArray(result) ? result : null
  } catch { return null }
}

export const readDefaults = (config) => runJson(config, ['defaults', '--json'])
export const readHealth = (config) => runJson(config, ['health', '--json'])
export const readRepoConfig = (config) => runJson(config, ['repo', 'list', '--json'])

export async function snapshot(config) {
  const collector = resolve(config.vibeOverlayDir, 'cwf/cfw_collect.py')
  const { stdout } = await run(config.pythonBin ?? '/usr/bin/python3', ['-I', collector, 'snapshot'], { env: cwfEnv(config) })
  const value = JSON.parse(stdout)
  if (!Array.isArray(value?.tasks)) throw new Error('Invalid cwf snapshot')
  return value
}

export function router(config, readSnapshot) {
  return Router()
    .get('/cwf/defaults', route(async (_req, res) => res.json(await readDefaults(config))))
    .get('/cwf/health', route(async (_req, res) => res.json(await readHealth(config))))
    .get('/cwf/repos', route(async (_req, res) => res.json(await readRepoConfig(config))))
    .get('/cwf/system', route(async (_req, res) => res.json(await readSystem(config))))
    .get('/cwf/sre', route(async (_req, res) => res.json(await readSreOverview(config))))
    .get('/cwf/tasks/:repo/:taskId', route(async (req, res) => res.json(await readTaskDetail(config, req.params.repo, req.params.taskId))))
    .get('/cwf/snapshot', route(async (_req, res) => {
      try { res.json(await readSnapshot()) } catch { res.json(null) }
    }))
}
