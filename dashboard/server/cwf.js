import { Router } from 'express'
import { resolve } from 'node:path'
import { cwfEnv, route, run } from './process.js'

export async function readDefaults(config) {
  try {
    const result = JSON.parse((await run(config.cwfBin, ['defaults', '--json'], { env: cwfEnv(config) })).stdout)
    return result && typeof result === 'object' && !Array.isArray(result) ? result : null
  } catch { return null }
}

export async function snapshot(config) {
  const collector = resolve(config.vibeOverlayDir, 'cwf/cfw_collect.py')
  const { stdout } = await run(config.pythonBin ?? '/usr/bin/python3', ['-I', collector, 'snapshot'], { env: cwfEnv(config) })
  const value = JSON.parse(stdout)
  if (!Array.isArray(value?.tasks)) throw new Error('Invalid cwf snapshot')
  return value
}

export const taskFor = (snapshot, id) => id && snapshot?.tasks.find((task) => task.key?.endsWith(`/${id}`))

export function router(config, readSnapshot) {
  return Router()
    .get('/cwf/defaults', route(async (_req, res) => res.json(await readDefaults(config))))
    .get('/cwf/snapshot', route(async (_req, res) => {
      try { res.json(await readSnapshot()) } catch { res.json(null) }
    }))
}
