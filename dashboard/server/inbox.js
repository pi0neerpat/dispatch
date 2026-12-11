import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Router } from 'express'
import { route } from './process.js'

export async function readInboxKey(config) {
  try { return (await readFile(resolve(config.cwfStateRoot, 'workflows/inbox-key'), 'utf8')).trim() }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

export function router(config) {
  return Router().get('/inbox-url', route(async (_req, res) => {
    const key = await readInboxKey(config)
    res.set('Cache-Control', 'no-store').json({
      url: key ? `http://127.0.0.1:${config.inboxPort}/?key=${encodeURIComponent(key)}` : null,
    })
  }))
}
