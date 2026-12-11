import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { watch } from 'node:fs'
import { join } from 'node:path'
import { agents } from './config.js'
import { httpError } from './process.js'

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const tail = (text) => text.trim().slice(-1600)

// Each adapter maps one parsed NDJSON line to normalized events.
function claudeEvents(line) {
  if (line.type === 'system' && line.subtype === 'init') return [{ type: 'session', id: line.session_id }]
  if (line.type === 'stream_event' && line.event?.type === 'content_block_delta') {
    const { delta } = line.event
    if (delta?.type === 'text_delta') return [{ type: 'text', text: delta.text }]
    if (delta?.type === 'thinking_delta') return [{ type: 'reasoning', text: delta.thinking }]
  }
  // Text arrives as partial deltas; assistant messages only contribute tool calls.
  if (line.type === 'assistant') return (line.message?.content ?? []).filter((part) => part.type === 'tool_use')
    .map((part) => ({ type: 'tool_call', id: part.id, name: part.name, args: part.input ?? {} }))
  if (line.type === 'user') return (line.message?.content ?? []).filter((part) => part.type === 'tool_result')
    .map((part) => ({ type: 'tool_result', id: part.tool_use_id, isError: !!part.is_error,
      result: typeof part.content === 'string' ? part.content : (part.content ?? []).map((c) => c.text ?? '').join('\n') }))
  if (line.type === 'result') return [line.is_error ? { type: 'error', error: String(line.result ?? line.subtype ?? 'Claude failed') } : { type: 'done' }]
  return []
}

export function codexEvents(line) {
  const item = line.item
  if (line.type === 'thread.started') return [{ type: 'session', id: line.thread_id }]
  if (line.type === 'turn.completed') return [{ type: 'done' }]
  if (line.type === 'turn.failed') return [{ type: 'error', error: line.error?.message ?? 'Codex turn failed' }]
  if (line.type === 'error') return [{ type: 'error', error: line.message ?? 'Codex error' }]
  if (!item) return []
  if (item.type === 'agent_message') return line.type === 'item.completed' ? [{ type: 'text', text: item.text }] : []
  if (item.type === 'reasoning') return line.type === 'item.completed' ? [{ type: 'reasoning', text: item.text }] : []
  const { id, type, ...args } = item
  if (line.type === 'item.started') return [{ type: 'tool_call', id, name: type, args }]
  if (line.type === 'item.completed') return [{ type: 'tool_call', id, name: type, args },
    { type: 'tool_result', id, result: item.aggregated_output ?? item.status ?? 'done', isError: item.status === 'failed' }]
  return []
}

function geminiEvents(line) {
  if (line.type === 'init') return [{ type: 'session', id: line.session_id }]
  if (line.type === 'message' && line.role === 'assistant') return [{ type: 'text', text: line.content ?? '' }]
  if (line.type === 'tool_use') return [{ type: 'tool_call', id: line.tool_id, name: line.tool_name, args: line.parameters ?? {} }]
  if (line.type === 'tool_result') return [{ type: 'tool_result', id: line.tool_id, isError: line.status === 'error',
    result: line.output ?? line.error?.message ?? line.status }]
  if (line.type === 'error' && line.severity !== 'warning') return [{ type: 'error', error: line.message ?? 'Gemini error' }]
  if (line.type === 'result') return [line.status === 'success' ? { type: 'done' } : { type: 'error', error: line.error?.message ?? 'Gemini turn failed' }]
  return []
}

export function claudeInvocation(bin, cwd, { prompt, sessionId, flags, env }) {
  return { bin, cwd, env, parse: claudeEvents, args: [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    ...flags, ...(sessionId ? ['--resume', sessionId] : []), '--', prompt,
  ] }
}

function invocation(config, agent, { repoDir, specDir, specFile, sessionId, prompt }, drafts, slug) {
  if (agent === 'claude') return claudeInvocation(config.claudeBin, repoDir, { prompt, sessionId, flags: [
    '--tools', 'Read,Glob,Grep,Skill,Edit,Write', '--add-dir', specDir,
    '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
    '--disallowedTools', `Edit(/${repoDir}/**)`, `Write(/${repoDir}/**)`,
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
  ] })
  if (agent === 'codex') return { bin: config.codexBin, cwd: specDir, parse: codexEvents,
    env: config.codexHome ? { CODEX_HOME: config.codexHome } : {},
    args: sessionId
      ? ['exec', 'resume', '--json', '--skip-git-repo-check', '-c', 'sandbox_mode="workspace-write"', sessionId, prompt]
      : ['exec', '--json', '-s', 'workspace-write', '--skip-git-repo-check', '-C', specDir, prompt] }
  const policy = join(specDir, '.gemini-policy.toml')
  drafts.write(slug, '.gemini-policy.toml', `[[rule]]\ntoolName = ["write_file", "replace"]\ndecision = "allow"\npriority = 100\nmodes = ["plan"]\nargsPattern = ${JSON.stringify(`"file_path":"${escapeRegex(specFile)}"`)}\n`)
  return { bin: config.geminiBin, cwd: specDir, parse: geminiEvents, args: [
    '-p', prompt, '-o', 'stream-json', '--approval-mode', 'plan', '--include-directories', repoDir,
    '--policy', policy, ...(sessionId ? ['-r', sessionId] : [])] }
}

const promptFor = ({ repoDir, specFile, idea, text }) => `You are drafting a product spec together with the user.
REPO_DIR: ${repoDir}
SPEC_FILE: ${specFile}
Read REPO_DIR as needed, but do not modify any file in REPO_DIR. SPEC_FILE is the only file you may create or edit.
Decide naturally whether to ask clarifying questions in chat or to write and edit SPEC_FILE directly. Keep chat replies brief; the spec itself belongs in SPEC_FILE.

Idea:
${idea}

User message:
${text}`

export function openEventStream(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
  res.write(': connected\n\n')
}

export function streamAgent({ bin, cwd, args, env, parse }, onEvent, onFinish, timeout = 20 * 60_000) {
  const child = spawn(bin, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = '', noise = '', buffer = '', error, done, timedOut
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeout)
  const line = (raw) => {
    if (!raw.trim()) return
    let parsed
    try { parsed = JSON.parse(raw) } catch { noise = (noise + raw + '\n').slice(-8000); return }
    if (!parsed || typeof parsed !== 'object') return
    for (const event of parse(parsed)) {
      if (event.type === 'error') error ??= event.error
      else if (event.type === 'done') done = true
      else onEvent(event)
    }
  }
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    lines.forEach(line)
  })
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000) })
  child.on('error', (failure) => { error ??= failure.message })
  child.on('close', (code) => {
    clearTimeout(timer)
    line(buffer)
    onFinish(timedOut ? 'Agent timed out' : error ?? (code === 0 && done ? null : tail(noise) || tail(stderr) || `Agent exited with code ${code}`))
  })
  return child
}

export function specChat(config, drafts, { timeout = 20 * 60_000 } = {}) {
  const active = new Map()
  const hubs = new Map()

  const emit = (slug, event) => {
    const data = `data: ${JSON.stringify(event)}\n\n`
    for (const res of hubs.get(slug)?.clients ?? []) res.write(data)
  }
  const publishSpec = (slug, force = false) => {
    const hub = hubs.get(slug)
    const content = drafts.optional(slug, 'spec.md')
    if (!hub || (!force && content === hub.content)) return
    hub.content = content
    emit(slug, { type: 'spec_updated', content, versions: drafts.versions(slug) })
  }
  const messages = (slug) => drafts.optional(slug, 'chat.jsonl').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const record = (slug, message) => drafts.append(slug, 'chat.jsonl', `${JSON.stringify(message)}\n`)

  function apply(run, event) {
    const { parts } = run.message
    const last = parts.at(-1)
    if (event.type === 'text' || event.type === 'reasoning') {
      if (!event.text) return
      if (last?.type === event.type) last.text += event.text
      else parts.push({ type: event.type, text: event.text })
      emit(run.slug, { type: event.type === 'text' ? 'message_delta' : 'reasoning_delta', text: event.text })
    } else if (event.type === 'tool_call') {
      const existing = parts.find((part) => part.type === 'tool-call' && part.toolCallId === event.id)
      if (existing) return
      parts.push({ type: 'tool-call', toolCallId: event.id ?? randomUUID(), toolName: event.name, args: event.args })
      emit(run.slug, { type: 'tool_call', id: event.id, name: event.name, args: event.args })
    } else if (event.type === 'tool_result') {
      const part = parts.find((part) => part.type === 'tool-call' && part.toolCallId === event.id)
      if (part) Object.assign(part, { result: event.result, isError: event.isError })
      emit(run.slug, { type: 'tool_result', id: event.id, result: event.result, isError: event.isError })
    } else if (event.type === 'session') {
      if (!run.reset) drafts.write(run.slug, 'session.json', `${JSON.stringify({ agent: run.agent, sessionId: event.id, updatedAt: new Date().toISOString() })}\n`)
    }
  }

  function finish(run) {
    const { slug } = run
    if (active.get(slug) === run) active.delete(slug)
    const error = run.cancelled ? null : run.error
    if (!run.reset) {
      if (run.message.parts.length || error) record(slug, { ...run.message, ts: new Date().toISOString(), ...(error ? { error } : {}) })
      const spec = drafts.optional(slug, 'spec.md')
      if (spec.trim() && spec !== run.specBefore) drafts.write(slug, `spec-v${(drafts.versions(slug)[0] ?? 0) + 1}.md`, spec)
    }
    const spec = drafts.optional(slug, 'spec.md')
    if (!active.has(slug) && drafts.get(slug).stage === 'drafting') drafts.update(slug, { stage: spec.trim() ? 'review' : 'idea', error: null })
    publishSpec(slug, true)
    emit(slug, error ? { type: 'turn_error', error } : { type: 'turn_done' })
  }

  function start(slug, { agent, text, quotes = [] }) {
    const draft = drafts.get(slug)
    const repo = config.repos.find(({ name }) => name === draft.repo)
    if (draft.mode !== 'spec-first' || !repo) throw httpError(400, 'Select a repo in spec-first mode')
    if (active.has(slug)) throw httpError(409, 'The agent is already running')
    const legacyBlocked = draft.stage === 'blocked' && draft.error?.startsWith('Spec: ')
    if (!['idea', 'review'].includes(draft.stage) && !legacyBlocked) throw httpError(409, 'This draft cannot be chatted about now')
    if (draft.agent && agent && agent !== draft.agent) throw httpError(409, `This draft is locked to ${draft.agent}; reset to switch`)
    const chosen = draft.agent ?? agent
    if (!agents(config).some(({ id, available }) => id === chosen && available)) throw httpError(400, 'Choose an available agent')
    let session = {}
    try { session = JSON.parse(drafts.optional(slug, 'session.json') || '{}') } catch { /* A corrupt session starts fresh. */ }
    const specDir = drafts.path(slug, '')
    const specFile = drafts.path(slug, 'spec.md')
    const quoted = quotes.map(({ quote }) => `> ${quote.replaceAll('\n', '\n> ')}`).join('\n\n')
    const command = invocation(config, chosen, { repoDir: repo.path, specDir, specFile,
      sessionId: session.agent === chosen ? session.sessionId : null,
      prompt: promptFor({ repoDir: repo.path, specFile, idea: draft.idea, text: quoted ? `${quoted}\n\n${text}` : text }) }, drafts, slug)
    record(slug, { id: randomUUID(), role: 'user', ts: new Date().toISOString(),
      parts: [...quotes.map(({ quote }) => ({ type: 'quote', text: quote })), { type: 'text', text }] })
    const updated = drafts.update(slug, { agent: chosen, stage: 'drafting', error: null })
    const run = { slug, agent: chosen, specBefore: drafts.optional(slug, 'spec.md'),
      message: { id: randomUUID(), role: 'assistant', parts: [] } }
    active.set(slug, run)
    run.child = streamAgent(command, (event) => apply(run, event), (error) => {
      run.error = error
      try { finish(run) } catch (error) { console.error(error) }
    }, timeout)
    return updated
  }

  function stop(slug) {
    const run = active.get(slug)
    if (!run) return false
    run.cancelled = true
    run.child.kill('SIGTERM')
    setTimeout(() => { if (run.child.exitCode === null && run.child.signalCode === null) run.child.kill('SIGKILL') }, 2000).unref()
    return true
  }

  return {
    start,
    running: (slug) => active.has(slug),
    chat(slug) {
      const draft = drafts.get(slug)
      const run = active.get(slug)
      return { agent: draft.agent ?? null, running: !!run, messages: [...messages(slug), ...(run ? [run.message] : [])] }
    },
    cancel(slug) {
      drafts.get(slug)
      if (!stop(slug)) throw httpError(409, 'No active agent turn')
      return drafts.get(slug)
    },
    reset(slug) {
      const draft = drafts.get(slug)
      const run = active.get(slug)
      if (run) { run.reset = true; stop(slug); active.delete(slug) }
      drafts.remove(slug, 'session.json')
      drafts.remove(slug, 'chat.jsonl')
      const stage = draft.stage === 'drafting' ? { stage: drafts.optional(slug, 'spec.md').trim() ? 'review' : 'idea' } : {}
      return drafts.update(slug, { agent: null, ...stage })
    },
    subscribe(slug, res) {
      drafts.get(slug)
      openEventStream(res)
      let hub = hubs.get(slug)
      if (!hub) {
        hub = { clients: new Set(), content: drafts.optional(slug, 'spec.md') }
        let timer
        // Watch the folder: atomic renames replace spec.md's inode and would end a file watch.
        hub.watcher = watch(drafts.path(slug, ''), (_event, file) => {
          if (file && file !== 'spec.md') return
          clearTimeout(timer)
          timer = setTimeout(() => { try { publishSpec(slug) } catch (error) { console.error(error) } }, 120)
        })
        hub.close = () => { clearTimeout(timer); hub.watcher.close() }
        hubs.set(slug, hub)
      }
      hub.clients.add(res)
      res.on('close', () => {
        hub.clients.delete(res)
        if (!hub.clients.size && hubs.get(slug) === hub) { hub.close(); hubs.delete(slug) }
      })
    },
  }
}
