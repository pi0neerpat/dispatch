import { Router, raw } from 'express'
import { join } from 'node:path'
import { expandHome } from './config.js'
import { httpError, route } from './process.js'
import { claudeInvocation, codexEvents, openEventStream, streamAgent } from './specChat.js'
import { transcribeAudio } from './overseerTranscribe.js'

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function router(config, readSnapshot, { timeout, transcribe = transcribeAudio } = {}) {
  const sessions = new Map()
  let active

  return Router()
    .get('/overseer/snapshot', route(async (_req, res) => {
      let snapshot
      try { snapshot = await readSnapshot() }
      catch { return res.status(503).json({ error: 'cwf snapshot unavailable' }) }
      if (!Array.isArray(snapshot?.tasks)) return res.status(503).json({ error: 'cwf snapshot unavailable' })
      const { cleared, ...visible } = snapshot
      res.json({ ...visible, agentActive: !!active, inspecting: [...(active?.inspecting ?? [])] })
    }))
    .post('/overseer/chat', route(async (req, res) => {
      const { message, tab = '', agent = 'claude' } = req.body ?? {}
      if (typeof message !== 'string' || !message.trim() || Buffer.byteLength(message) > 32_768 || message.includes('\0')) {
        throw httpError(400, 'Enter a message of up to 32 KiB')
      }
      if (typeof tab !== 'string' || (tab && !/^[a-f0-9-]{36}$/.test(tab))) throw httpError(400, 'Invalid Overseer tab session')
      if (!['claude', 'codex'].includes(agent)) throw httpError(400, 'Invalid Overseer agent')
      if (active) throw httpError(409, 'The Overseer is already working')

      const inspecting = new Set()
      active = { inspecting }
      try {
        const { tasks = [] } = await Promise.resolve().then(readSnapshot).catch(() => ({})) ?? {}
        const taskMatches = tasks.filter(({ task_id }) => task_id).map(({ key, task_id }) =>
          [key, new RegExp(`(?<![\\w-])${escape(task_id)}(?![\\w-])`)])
        const cwd = join(config.cwfStateRoot, 'overseer', 'clone')
        const sessionKey = `${tab}:${agent}`
        const sessionId = sessions.get(sessionKey)
        const command = agent === 'claude'
          ? claudeInvocation(config.claudeBin, cwd, {
            prompt: message.trim(), sessionId,
            env: { CLAUDE_CONFIG_DIR: expandHome('~/.claude-overseer') },
            flags: ['--dangerously-skip-permissions'],
          })
          : { bin: config.codexBin, cwd, parse: codexEvents,
            env: config.codexHome ? { CODEX_HOME: config.codexHome } : {},
            args: sessionId
              ? ['exec', 'resume', '--json', '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check', sessionId, '--', message.trim()]
              : ['exec', '--json', '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check', '-C', cwd, '--', message.trim()] }
        const emit = (event) => {
          if (!res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`)
        }
        streamAgent(command, (event) => {
          if (event.type === 'session' && event.id) sessions.set(sessionKey, event.id)
          if (event.type === 'text') emit(event)
          if (event.type === 'tool_call') {
            const input = JSON.stringify(event.args)
            const before = inspecting.size
            for (const [key, pattern] of taskMatches) if (pattern.test(input)) inspecting.add(key)
            if (before !== inspecting.size) emit({ type: 'activity', agentActive: true, inspecting: [...inspecting] })
          }
        }, (error) => {
          active = undefined
          emit(error ? { type: 'turn_error', error } : { type: 'turn_done' })
          res.end()
        }, timeout)
        openEventStream(res)
        emit({ type: 'activity', agentActive: true, inspecting: [] })
      } catch (error) {
        active = undefined
        throw error
      }
    }))
    .post('/overseer/transcribe', raw({ type: 'audio/*', limit: '12mb', inflate: false }), route(async (req, res) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw httpError(400, 'Record some audio first')
      res.json({ text: await transcribe(req.body) })
    }))
}
