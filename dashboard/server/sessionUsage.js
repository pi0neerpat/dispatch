import { createReadStream } from 'node:fs'
import { glob, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

export const sessionId = (value) => typeof value === 'string' && /^[a-z0-9-]{1,80}$/i.test(value)
const absolute = (value) => typeof value === 'string' && isAbsolute(value) && !value.includes('\0')
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null
const json = (line) => { try { return JSON.parse(line) } catch { return null } }
const cachedFiles = new Map()

async function* records(file) {
  const stream = createReadStream(file, { encoding: 'utf8' })
  const reader = createInterface({ input: stream, crlfDelay: Infinity })
  try {
    for await (const line of reader) {
      const record = json(line)
      if (record) yield record
    }
  } finally { reader.close(); stream.destroy() }
}

export async function readSessionEvents(file) {
  const events = []
  try {
    for await (const record of records(file)) {
      if (record.type === 'session_start' && sessionId(record.session_id)) events.push(record)
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  return events
}

const codexPrices = new Map([
  ['gpt-6.2-astra', [4, 0.20, 20]],
  ['gpt-6.2-sol', [1, 0.05, 5]],
  ['gpt-6.1-sol', [1, 0.05, 5]],
  ['gpt-6.1-terra', [0.50, 0.025, 2.50]],
  ['gpt-5.4', [1.25, 0.13, 7.50]],
  ['gpt-5.4-mini', [0.75, 0.075, 4.50]],
])

export function priceUsage(usage, harness, model = '') {
  const input = count(usage?.input_tokens)
  const output = count(usage?.output_tokens)
  const claude = harness === 'claude'
  const read = count(claude ? usage?.cache_read_input_tokens : usage?.cached_input_tokens)
  const write = claude ? count(usage?.cache_creation_input_tokens) : null
  const parts = claude ? [input, output, read, write] : [input, output]
  const total = count(usage?.total_tokens) ?? (parts.some((part) => part !== null)
    ? parts.reduce((sum, part) => sum + (part ?? 0), 0) : null)
  if (total === null) return null

  const name = typeof model === 'string' ? model.toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/, '') : ''
  // https://developers.openai.com/api/docs/pricing and https://platform.claude.com/docs/en/about-claude/pricing
  // shortcut: unknown models use the provider's default estimate, add rates as models are adopted.
  const [inputPrice, readPrice, outputPrice] = claude
    ? name.includes('sonnet') ? [2, 0.10, 10] : [5, name.includes('opus-5-5') || name === 'opus' ? 0.25 : 0.50, 25]
    : codexPrices.get(name) ?? codexPrices.get('gpt-6.2-sol')
  const cached = claude ? read ?? 0 : Math.min(read ?? 0, input ?? 0)
  const uncached = (input ?? 0) - (claude ? 0 : cached)
  const unclassified = Math.max(0, total - uncached - cached - (write ?? 0) - (output ?? 0))
  const extendedWrite = Math.min(write ?? 0, count(usage?.cache_creation?.ephemeral_1h_input_tokens) ?? 0)
  const cost = ((uncached + unclassified) * inputPrice + cached * readPrice + (output ?? 0) * outputPrice +
    ((write ?? 0) - extendedWrite) * inputPrice * 1.25 + extendedWrite * inputPrice * 2) / 1e6
  return { tokens: total, costUsd: cost }
}

async function readUsage(file, harness, model) {
  try {
    const info = await stat(file)
    if (!info.isFile()) return null
    const key = `${file}\0${model}`
    const cached = cachedFiles.get(key)
    if (cached?.mtime === info.mtimeMs && cached.size === info.size) return cached.result

    let usage = null
    const points = []
    const messages = new Map()
    for await (const { type, payload, message, uuid, timestamp, created_at: createdAt } of records(file)) {
      const at = timestamp ?? createdAt
      if (harness === 'codex' && type === 'event_msg' && payload?.type === 'token_count') {
        const next = priceUsage(payload.info?.total_token_usage, harness, model)
        if (!next) continue
        const tokens = next.tokens - (usage?.tokens ?? 0)
        const costUsd = next.costUsd - (usage?.costUsd ?? 0)
        if (tokens || costUsd) points.push({ timestamp: at, tokens, costUsd })
        usage = next
      }
      if (harness === 'claude' && type === 'assistant' && message?.usage && (message.id || uuid)) {
        messages.set(message.id || uuid, { timestamp: at, usage: priceUsage(message.usage, harness, message.model ?? model) })
      }
    }
    for (const { timestamp, usage: entry } of messages.values()) {
      if (!entry) continue
      usage ??= { tokens: 0, costUsd: 0 }
      usage.tokens += entry.tokens
      usage.costUsd += entry.costUsd
      points.push({ timestamp, ...entry })
    }
    const result = usage && { usage, points }
    if (cachedFiles.size >= 256) cachedFiles.delete(cachedFiles.keys().next().value)
    cachedFiles.set(key, { mtime: info.mtimeMs, size: info.size, result })
    return result
  } catch { return null }
}

function codexDays(at) {
  // Rollout directories use the launching process's local date.
  return [-1, 0, 1].map((day) => new Date(at + day * 86_400_000).toISOString().slice(0, 10).replaceAll('-', '/'))
}

async function listRollouts(root, days, pattern = '*.jsonl') {
  const rollouts = []
  for await (const file of glob(days.map((day) => `${day}/rollout-${pattern}`), { cwd: root })) {
    const path = join(root, file)
    try {
      for await (const { type, payload } of records(path)) {
        if (type === 'session_meta' && sessionId(payload?.id)) {
          rollouts.push({ path, id: payload.id, cwd: payload.cwd, timestamp: payload.timestamp })
        }
        break
      }
    } catch { /* a rollout may be pruned while the directory is read */ }
  }
  return rollouts
}

export function nativeUsageReader(config, task) {
  const rollouts = new Map()
  const checkouts = [task.worktree, task.primary_checkout].filter(absolute).map((path) => resolve(path))
  return async (id, session) => {
    const { harness, model } = session
    if (harness === 'claude') {
      const nativeId = sessionId(session.native_session_id) ? session.native_session_id : id
      const home = [session.claude_config_dir, config.claudeConfigDir, process.env.CLAUDE_CONFIG_DIR,
        join(homedir(), '.claude')].find(absolute)
      const projects = join(home, 'projects')
      const paths = []
      for await (const file of glob(`*/${nativeId}.jsonl`, { cwd: projects })) paths.push(file)
      const preferred = checkouts.map((checkout) => join(checkout.replace(/[^a-z0-9-]/gi, '-'), `${nativeId}.jsonl`))
      const match = preferred.find((file) => paths.includes(file)) ?? (paths.length === 1 ? paths[0] : null)
      return match ? { id: `claude:${nativeId}`, read: () => readUsage(join(projects, match), harness, model) } : null
    }
    if (harness !== 'codex') return null

    const at = Date.parse(session.at)
    const nativeId = [session.thread_id, session.native_session_id].find(sessionId)
    const homes = [session.codex_home, config.codexHome].filter(absolute).slice(0, 1)
    if (!homes.length) homes.push(process.env.CODEX_HOME, join(homedir(), '.codex'), join(homedir(), '.codex-bravo'))
    const matches = []
    const roots = [...new Set(homes.filter(absolute))].map((home) => join(home, 'sessions'))
    const knownId = nativeId ?? id
    if (nativeId || !Number.isFinite(at)) {
      for (const root of roots) {
        const exact = (await listRollouts(root, ['*/*/*'], `*-${knownId}.jsonl`)).find((match) => match.id === knownId)
        if (exact) return { id: `codex:${exact.id}`, read: () => readUsage(exact.path, harness, model) }
      }
      return null
    }
    for (const root of roots) {
      const days = codexDays(at)
      const key = join(root, days.join(','))
      if (!rollouts.has(key)) rollouts.set(key, listRollouts(root, days))
      matches.push(...await rollouts.get(key))
    }
    const exact = matches.find((match) => match.id === knownId)
    if (exact) return { id: `codex:${exact.id}`, read: () => readUsage(exact.path, harness, model) }

    // Older cwf Codex IDs are synthetic. Only attribute a unique rollout launched in the task checkout.
    const candidates = matches.filter((match) => {
      const delay = Date.parse(match.timestamp) - at
      return delay >= 0 && delay <= 30_000 && absolute(match.cwd) && checkouts.includes(resolve(match.cwd))
    })
    if (candidates.length !== 1) return null
    const [match] = candidates
    return { id: `codex:${match.id}`, read: () => readUsage(match.path, harness, model) }
  }
}
