import { Router } from 'express'
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { readInboxKey } from './inbox.js'
import { buildWorkflowSre, readJsonFile, readJsonlTail, readTaskDetail } from './observability.js'
import { cwfEnv, failure, httpError, route, run } from './process.js'

const actions = ['reply', 'resume', 'nudge', 'feedback']
const complete = new Set(['cancelled', 'cleanup', 'done', 'merged', 'terminal'])

async function readOverseerHistory(config, detail) {
  const root = resolve(config.cwfStateRoot, 'overseer')
  const taskDir = resolve(config.cwfStateRoot, 'workflows', detail.repo_key, detail.task_id)
  // shortcut: the newest 2 MiB, increase the window if older incidents need to be shown
  const records = await readJsonlTail(resolve(root, 'runs.jsonl'), 2_000, 2 * 1024 * 1024)
  const matching = []
  const checked = new Map()
  for (const record of records.reverse()) {
    if (record.task_dir !== taskDir) {
      if (record.task_dir || record.kind !== 'incident' || typeof record.key !== 'string') continue
      const name = record.key.replace(/[^A-Za-z0-9._-]/g, '_')
      if (!name || name.length > 240) continue
      if (!checked.has(record.key)) {
        const incidents = await Promise.all(['pending', 'open', 'closed'].map((bucket) =>
          readJsonFile(resolve(root, 'incidents', bucket, name + '.json'))))
        checked.set(record.key, incidents.some((incident) =>
          incident?.key === record.key && incident.task_dir === taskDir))
      }
      if (!checked.get(record.key)) continue
    }
    const summaries = Array.isArray(record.actions) ? record.actions.slice(0, 6).map((action) =>
      [action?.type, action?.detail].filter((value) => typeof value === 'string').join(' · ')) : []
    matching.push({
      at: record.ended_at || record.started_at,
      type: 'Overseer run',
      summary: [record.outcome, ...summaries, record.error].filter(Boolean).join(' · ').slice(0, 1_500),
    })
    if (matching.length === 12) break
  }
  return matching.reverse()
}

function readSreHistory(detail) {
  const { repo_key, task_id, task, events, results } = detail
  const history = buildWorkflowSre(repo_key, task_id, task, events, results)
  if (!history) return []
  const attempts = history.interventions.map((entry) => ({
    at: entry.endedAt || entry.at,
    type: entry.step ?? 'SRE attempt',
    summary: [entry.status, entry.summary || entry.detail || entry.reason].filter(Boolean).join(' · '),
  }))
  const issues = history.issues.map(({ at, reason, detail: summary }) => ({ at, type: reason, summary }))
  return [...attempts, ...issues].sort((first, second) =>
    String(first.at ?? '').localeCompare(String(second.at ?? ''))).slice(-12)
}

async function readDetail(config, { repo, taskId }) {
  const detail = await readTaskDetail(config, repo, taskId)
  if (detail.task.repo_key !== repo || detail.task.task_id !== taskId) throw httpError(404, 'Task not found')
  return detail
}

function cliActions(task) {
  const eligible = []
  const canResume = task.engine === 'v2' ? task.state === 'paused' && typeof task.pause_reason === 'string' &&
    ['build', 'verify', 'design_audit', 'review', 'cleanup'].includes(task.step || 'build') : task.state === 'blocked'
  if (canResume && typeof task.worktree === 'string' && task.worktree.startsWith('/')) eligible.push('resume')
  if (task.engine !== 'v2' && !complete.has(task.state)) eligible.push('nudge')
  return eligible
}

function needsInbox(task) {
  return task.engine !== 'v2' ? !complete.has(task.state) : ['paused', 'ready_for_human'].includes(task.state)
}

async function inbox(config, path, body) {
  const key = await readInboxKey(config)
  if (!key) throw httpError(424, 'cwf Inbox is unavailable')
  let response
  let result
  try {
    response = await fetch(`http://127.0.0.1:${config.inboxPort}${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(3_000),
      headers: { 'X-Cwf-Key': key, ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    })
    result = await response.json()
  } catch { throw httpError(424, 'cwf Inbox is unavailable') }
  if (!response.ok) throw httpError(response.status >= 500 ? 424 : response.status, result?.error || 'cwf Inbox action failed')
  return result
}

async function inboxItems(config, task) {
  const { items } = await inbox(config, '/api/items')
  if (!Array.isArray(items)) throw httpError(424, 'cwf Inbox is unavailable')
  const ids = new Set()
  const duplicates = new Set()
  for (const item of items) {
    if (typeof item?.id !== 'string') continue
    if (ids.has(item.id)) duplicates.add(item.id)
    else ids.add(item.id)
  }
  return items.filter((item) => item?.task_id === task.task_id && item.repo_key === task.repo_key &&
    typeof item.id === 'string' && !duplicates.has(item.id))
}

const decisionItem = (items) => items.find((item) => item.lane === 'decide' && typeof item.question === 'string' &&
  Array.isArray(item.options) && item.options.every((option) => typeof option === 'string') && item.options.length)
const reviewItem = (items) => items.find((item) => item.lane === 'review' && item.condition === 'product_review')

export function router(config) {
  return Router()
    .get('/overseer/tasks/:repo/:taskId', route(async (req, res) => {
      const detail = await readDetail(config, req.params)
      const { task } = detail
      const [overseerHistory, items] = await Promise.all([
        readOverseerHistory(config, detail),
        needsInbox(task) ? inboxItems(config, task).catch(() => null) : [],
      ])
      const decision = decisionItem(items ?? [])
      const eligible = cliActions(task)
      if (decision) eligible.push('reply')
      if (reviewItem(items ?? [])) eligible.push('feedback')
      const prompt = decision ? { question: decision.question, options: decision.options, since: decision.since } :
        task.state === 'paused' && task.escalation?.question ? { question: task.escalation.question, options: [] } : null
      res.set('Cache-Control', 'no-store').json({
        task: { task_id: task.task_id, state: task.state, step: task.step, outcome: task.outcome, timestamps: task.timestamps },
        events: detail.events.slice(-12),
        sreHistory: readSreHistory(detail),
        overseerHistory,
        actions: eligible,
        prompt,
        inboxUnavailable: items === null,
      })
    }))
    .post('/overseer/tasks/:repo/:taskId/actions', route(async (req, res) => {
      const { action, message = '', choice, since } = req.body ?? {}
      if (!actions.includes(action)) throw httpError(400, 'Unsupported action')
      if (typeof message !== 'string' || message.includes('\0') || Buffer.byteLength(message) > 8_192) {
        throw httpError(400, 'Enter a message of up to 8 KiB')
      }
      const detail = await readDetail(config, req.params)
      const { task } = detail
      const text = message.trim()
      if (action === 'reply' || action === 'feedback') {
        if (!needsInbox(task)) throw httpError(409, 'Workflow no longer needs a response')
        const items = await inboxItems(config, task)
        if (action === 'reply') {
          const item = decisionItem(items)
          if (!item || item.since !== since || !item.options.includes(choice)) throw httpError(409, 'Decision is no longer available')
          return res.json(await inbox(config, '/api/decide', { item_id: item.id, choice }))
        }
        if (!text) throw httpError(400, 'Enter feedback first')
        if (!reviewItem(items)) throw httpError(409, 'Workflow no longer needs review')
        return res.json(await inbox(config, '/api/feedback', { task_id: task.task_id, text }))
      }
      if (!cliActions(task).includes(action)) throw httpError(409, 'Action is unavailable for this workflow')
      if (action === 'nudge' && !text) throw httpError(400, 'Enter a message to send with the nudge')
      const env = cwfEnv(config)
      delete env.CWF_SESSION_ID
      delete env.CWF_MANAGER

      const args = action === 'nudge'
        ? ['manager', 'wake', `--task=${task.task_id}`, `--message=${text}`]
        : ['resume', `--task=${task.task_id}`, `--reason=${text || 'Resumed by Patrick from Dispatch.'}`]
      if (action === 'resume' && task.engine === 'v2') args.push(`--expected-pause-reason=${task.pause_reason}`)
      let cwd
      if (action === 'resume') {
        try {
          cwd = await realpath(task.worktree)
          const status = await run(config.cwfBin, ['status', '--offline', '--json', `--task=${task.task_id}`], { cwd, env, timeout: 5000 })
          const resolved = JSON.parse(status.stdout)
          const taskDir = await realpath(resolve(config.cwfStateRoot, 'workflows', detail.repo_key, detail.task_id))
          if (resolved.task_id !== task.task_id || resolved.repo_key !== task.repo_key ||
              await realpath(resolved.task_dir) !== taskDir) throw new Error('Task mismatch')
        } catch { throw httpError(409, 'cwf could not resolve this workflow in its checkout') }
      }
      try {
        const result = await run(config.cwfBin, args, { env, cwd })
        res.json({ result: result.stdout.trim() })
      } catch (error) {
        if (error.code === 'ENOENT' || error.killed) throw httpError(424, 'cwf or the workflow checkout is unavailable')
        throw httpError(409, failure(error))
      }
    }))
}
