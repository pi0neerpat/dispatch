import { Router } from 'express'
import { glob, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { readInboxKey } from './inbox.js'
import { buildWorkflowSre, readJsonFile, readJsonlTail, readTaskDetail, readTextCapped } from './observability.js'
import { cwfEnv, failure, httpError, route, run } from './process.js'
import { nativeUsageReader, priceUsage, sessionId } from './sessionUsage.js'

const actions = ['reply', 'resume', 'nudge', 'feedback']
const terminalStates = new Set(['cancelled', 'done', 'merged', 'terminal'])
const complete = new Set([...terminalStates, 'cleanup'])
const srePhases = new Set(['sre', 'sre_gate', 'sre_deploy'])
const maxSpecBytes = 1_048_576

const timestamp = (value) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

function githubOrigin(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password ||
        url.search || url.hash || !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?\/?$/.test(url.pathname)) return null
    return `https://github.com${url.pathname.replace(/\.git\/?$/, '').replace(/\/$/, '')}`
  } catch { return null }
}

function githubSpecUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password ||
        url.search || url.hash || url.pathname.includes('%') ||
        !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/blob\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(url.pathname)) return null
    return url.href
  } catch { return null }
}

function taskSpecUrl(task, origin) {
  const explicit = githubSpecUrl(task.spec_url || task.spec?.url)
  if (explicit) return explicit
  const { path, revision } = task.spec ?? {}
  if (!origin || typeof path !== 'string' || !isAbsolute(path) ||
      typeof revision !== 'string' || !/^[a-f0-9]{40}$/i.test(revision)) return null
  for (const root of [task.worktree, task.primary_checkout]) {
    if (typeof root !== 'string' || !isAbsolute(root)) continue
    const file = relative(root, path).split(sep).join('/')
    if (/^plans\/(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+\.md$/i.test(file)) {
      return githubSpecUrl(`${origin}/blob/${revision}/${file}`)
    }
  }
  return null
}

function relativeSpec(root, path) {
  if (typeof root !== 'string' || !isAbsolute(root)) return null
  const file = relative(root, path)
  return !file.startsWith(`..${sep}`) && !isAbsolute(file) && /\.md$/i.test(file) ? file : null
}

async function localTaskSpec(task) {
  const path = task.spec?.path
  if (typeof path !== 'string' || !isAbsolute(path)) return null
  const { worktree, primary_checkout } = task
  const worktreeFile = relativeSpec(worktree, path)
  const repoName = typeof task.repo === 'string' && /^[\w.-]+\/([a-z0-9][\w.-]*)$/i.exec(task.repo)?.[1]
  const sibling = worktreeFile && repoName ? resolve(dirname(worktree), repoName) : null
  for (const [checkout, file] of [[worktree, worktreeFile],
    [primary_checkout, relativeSpec(primary_checkout, path) ?? worktreeFile], [sibling, worktreeFile]]) {
    if (typeof checkout !== 'string' || !isAbsolute(checkout) || !file) continue
    try {
      const root = await realpath(checkout)
      const resolved = await realpath(resolve(root, file))
      if (!relativeSpec(root, resolved)) continue
      const info = await stat(resolved)
      if (info.isFile() && info.size <= maxSpecBytes) return resolved
    } catch { /* The checkout or spec may have been removed. */ }
  }
  return null
}

async function recordedUsage(config, { task, sessionEvents, results, repo_key, task_id }, rollouts) {
  const sessions = new Map(sessionEvents.map((event) => [event.session_id, event]))
  if (sessionId(task.session?.id) && !sessions.has(task.session.id)) {
    sessions.set(task.session.id, { ...task.session, at: task.session.started_at })
  }
  const sreDir = resolve(config.cwfStateRoot, 'workflows', repo_key, task_id, 'sre')
  const workerIds = [...sessions].filter(([, { phase }]) => srePhases.has(phase)).map(([id]) => id)
  const workers = await Promise.all(workerIds.map(async (id) =>
    [id, await readJsonFile(resolve(sreDir, `worker-${id}.json`), 65_536)]))
  const reports = new Map(workers.filter(([, data]) => data?.type === 'result'))
  for (const result of results) {
    const id = result.session_id ?? result.file.replace(/\.json$/, '')
    if (sessions.has(id) && (result.usage || Number.isFinite(result.total_cost_usd))) reports.set(id, result)
  }
  const nativeUsage = nativeUsageReader(config, task, rollouts)
  const matched = await Promise.all([...sessions].map(async ([id, session]) => ({
    id,
    report: reports.get(id),
    session,
    native: await nativeUsage(id, session),
  })))
  const totals = { tokens: null, costUsd: null, costEstimated: false }
  const series = []
  const counted = new Set()
  for (const { id, report, session, native } of matched.sort((a, b) => Number(!!b.report) - Number(!!a.report))) {
    const key = native?.id ?? `${session.harness}:${id}`
    if (counted.has(key)) continue
    const reported = priceUsage(report?.usage, session.harness, report?.model ?? session.model)
    const recorded = reported ? null : await native?.read()
    const usage = reported ?? recorded?.usage
    const reportedCost = report?.total_cost_usd
    const hasReportedCost = Number.isFinite(reportedCost) && reportedCost >= 0
    if (!usage && !hasReportedCost) continue
    counted.add(key)
    if (usage) totals.tokens = (totals.tokens ?? 0) + usage.tokens
    totals.costUsd = (totals.costUsd ?? 0) + (hasReportedCost ? reportedCost : usage.costUsd)
    totals.costEstimated ||= !hasReportedCost
    const fallbackAt = [session.at, task.timestamps?.created].find((at) => timestamp(at) !== null)
    const reportAt = [report?.timestamp, report?.at, fallbackAt].find((at) => timestamp(at) !== null)
    let points = recorded?.points ?? []
    if (points.length && hasReportedCost && usage.costUsd > 0) {
      points = points.map((point) => ({ ...point, costUsd: point.costUsd * reportedCost / usage.costUsd }))
    } else if (points.length && hasReportedCost && reportedCost > 0) {
      points = [...points, { timestamp: reportAt, costUsd: reportedCost, tokens: 0 }]
    } else if (!points.length) {
      points = [{ timestamp: reportAt, tokens: usage?.tokens ?? 0, costUsd: hasReportedCost ? reportedCost : usage.costUsd }]
    }
    for (const point of points) {
      const at = timestamp(point.timestamp) ?? timestamp(fallbackAt)
      if (at !== null) series.push({ ...point, at })
    }
  }
  let tokens = 0
  let costUsd = 0
  totals.series = []
  for (const point of series.sort((a, b) => a.at - b.at)) {
    tokens += point.tokens
    costUsd += point.costUsd
    const timestamp = new Date(point.at).toISOString()
    const cumulative = { timestamp, tokens, costUsd }
    if (totals.series.at(-1)?.timestamp === timestamp) totals.series[totals.series.length - 1] = cumulative
    else totals.series.push(cumulative)
  }
  return totals
}

function taskTelemetry({ task, events, sessionEvents, results }) {
  const created = timestamp(task.timestamps?.created)
  const open = new Map()
  const sessions = []
  const modelName = (value) => typeof value === 'string' && value ? value : null
  const models = new Map(results.filter(({ session_id, model }) => session_id && modelName(model))
    .map(({ session_id, model }) => [session_id, model]))
  if (task.session?.id && modelName(task.session.model)) models.set(task.session.id, task.session.model)
  for (const event of events) {
    if (!['session_start', 'session_end'].includes(event.type)) continue
    const id = typeof event.session_id === 'string' ? event.session_id : null
    const at = typeof event.at === 'string' && timestamp(event.at) !== null ? event.at : null
    if (event.type === 'session_start') {
      const session = {
        phase: typeof event.phase === 'string' ? event.phase : null,
        startAt: at,
        endAt: null,
        seconds: null,
        model: modelName(event.model) ?? models.get(id) ?? null,
        harness: typeof event.harness === 'string' && event.harness ? event.harness : null,
        active: false,
      }
      sessions.push(session)
      if (id) {
        const pending = open.get(id) ?? []
        pending.push(session)
        open.set(id, pending)
      }
    } else if (id && open.has(id)) {
      const pending = open.get(id)
      const session = pending.shift()
      if (!pending.length) open.delete(id)
      if (session && session.startAt && at && timestamp(at) >= timestamp(session.startAt)) {
        session.endAt = at
        session.seconds = Math.floor((timestamp(at) - timestamp(session.startAt)) / 1000)
      }
    }
  }

  const now = Date.now()
  const activeSessions = [...open.values()].flat()
  for (const session of activeSessions) {
    if (task.state === 'active' && session.startAt && task.session?.ended !== true) {
      session.active = true
      session.seconds = Math.max(0, Math.floor((now - timestamp(session.startAt)) / 1000))
    }
  }
  const workflowSessions = sessions.filter(({ phase, model }) => model && !srePhases.has(phase))
  const current = workflowSessions.findLast(({ active, phase }) => active && phase === task.step) ||
    workflowSessions.findLast(({ active }) => active)
  const recent = current || (modelName(task.session?.model) && !srePhases.has(task.session.step) ? task.session : null) ||
    workflowSessions.at(-1) || sessionEvents.findLast(({ phase, model }) => modelName(model) && !srePhases.has(phase))
  const model = recent ? { name: recent.model, harness: recent.harness || null } : null
  const finalTransition = events.findLast((event) => ['transition', 'v2_state'].includes(event.type) &&
    terminalStates.has(event.to) && timestamp(event.at) !== null)
  const wallEnd = terminalStates.has(task.state)
    ? timestamp(finalTransition?.at) ?? timestamp(task.timestamps?.updated)
    : now
  const wallSeconds = created !== null && Number.isFinite(wallEnd) && wallEnd >= created
    ? Math.floor((wallEnd - created) / 1000)
    : null
  const durations = sessions.map((session) => session.seconds).filter(Number.isFinite)
  const elapsedSessions = sessions.map((session) => ({
    phase: session.phase,
    start: created !== null && timestamp(session.startAt) !== null ? (timestamp(session.startAt) - created) / 1000 : null,
    end: created !== null && timestamp(session.endAt) !== null ? (timestamp(session.endAt) - created) / 1000 : null,
    startAt: session.startAt,
    endAt: session.endAt,
    seconds: session.seconds,
    model: session.model,
    harness: session.harness,
    active: session.active,
  }))
  const origin = githubOrigin(task.github_origin)
  return {
    sessions: elapsedSessions,
    wallSeconds,
    agentSeconds: durations.length ? durations.reduce((total, seconds) => total + seconds, 0) : null,
    model,
    specUrl: taskSpecUrl(task, origin),
    prUrl: origin && Number.isSafeInteger(task.pr) && task.pr > 0 ? `${origin}/pull/${task.pr}` : null,
  }
}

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

async function readDetail(config, { repo, taskId }, includeSessionUsage = false) {
  const detail = await readTaskDetail(config, repo, taskId, { includeSessionUsage })
  if (detail.task.repo_key !== repo || detail.task.task_id !== taskId) throw httpError(404, 'Task not found')
  return detail
}

async function workflowCostAverage(config) {
  const workflows = resolve(config.cwfStateRoot, 'workflows')
  const paths = await Array.fromAsync(glob('*/*/task.json', { cwd: workflows }))
  const tasks = paths.values()
  const rollouts = new Map()
  // Receipts only caches finished workflows in the default cwf store.
  const receipts = workflows === resolve(homedir(), '.local/state/clauffice/workflows')
    ? await readJsonFile(resolve(homedir(), 'Library/Caches/vibe-proof.json'), 1_048_576)
    : null
  const uniqueIds = new Map()
  for (const path of paths) {
    const [, id] = path.split(sep)
    uniqueIds.set(id, !uniqueIds.has(id))
  }
  let count = 0
  let total = 0
  let wallTotal = 0
  let wallCount = 0
  let agentTotal = 0
  let agentCount = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    for await (const path of tasks) {
      const [repo, taskId] = path.split(sep)
      const cached = uniqueIds.get(taskId) ? receipts?.[taskId]?.cost : null
      const detail = await readDetail(config, { repo, taskId }, true).catch((error) => {
        if (error.status === 404) return null
        throw error
      })
      if (!detail) continue
      const { task } = detail
      const hasCachedCost = Number.isFinite(cached) && cached >= 0 && task.worktree &&
        (task.state === 'done' || task.state === 'terminal' && ['done', 'merged'].includes(task.outcome))
      const costUsd = hasCachedCost ? cached : (await recordedUsage(config, detail, rollouts)).costUsd
      if (!Number.isFinite(costUsd)) continue
      total += costUsd
      count++
      if (!terminalStates.has(task.state)) continue
      const { wallSeconds, agentSeconds } = taskTelemetry(detail)
      if (Number.isFinite(wallSeconds)) {
        wallTotal += wallSeconds
        wallCount++
      }
      if (Number.isFinite(agentSeconds)) {
        agentTotal += agentSeconds
        agentCount++
      }
    }
  }))
  // Receipts averages one total per feature. Include any cwf state with a recorded cost.
  return { averageCostUsd: count ? total / count : null, workflowCount: count,
    averageWallSeconds: wallCount ? wallTotal / wallCount : null,
    averageAgentSeconds: agentCount ? agentTotal / agentCount : null }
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

function operatorQuestion(question, pauseReason) {
  const code = typeof pauseReason === 'string' && /^\w+/.exec(pauseReason)?.[0]
  return typeof question === 'string' && !(code && question.startsWith(`${code}:`)) ? question : ''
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

const decisionItems = (items) => items.filter((item) => item.lane === 'decide' && typeof item.question === 'string' &&
  Array.isArray(item.options) && item.options.every((option) => typeof option === 'string') && item.options.length)
const reviewItem = (items) => items.find((item) => item.lane === 'review' && item.condition === 'product_review')

export function router(config) {
  let average
  let averageExpiresAt = 0
  return Router()
    .get('/overseer/workflow-cost-average', route(async (_req, res) => {
      if (!average || Date.now() >= averageExpiresAt) {
        averageExpiresAt = Infinity
        average = workflowCostAverage(config).then((result) => {
          averageExpiresAt = Date.now() + 60_000
          return result
        }, (error) => {
          average = undefined
          throw error
        })
      }
      res.set('Cache-Control', 'no-store').json(await average)
    }))
    .get('/overseer/tasks/:repo/:taskId', route(async (req, res) => {
      const detail = await readDetail(config, req.params, true)
      const { task } = detail
      const telemetry = taskTelemetry(detail)
      const [overseerHistory, items, usage, localSpec] = await Promise.all([
        readOverseerHistory(config, detail),
        needsInbox(task) ? inboxItems(config, task).catch(() => null) : [],
        recordedUsage(config, detail),
        telemetry.specUrl ? null : localTaskSpec(task),
      ])
      if (localSpec) telemetry.specUrl = `/api/overseer/tasks/${encodeURIComponent(detail.repo_key)}/${encodeURIComponent(detail.task_id)}/spec`
      const prompts = decisionItems(items ?? []).map(({ id, question, options, since, condition, sender }) => ({
        id, question: operatorQuestion(question, task.pause_reason), options, since,
        sender: sender === 'sre' || condition === 'blocked' ? 'sre' : 'overseer',
      }))
      const eligible = cliActions(task)
      if (prompts.length) eligible.push('reply')
      if (reviewItem(items ?? [])) eligible.push('feedback')
      const prompt = prompts[0] ?? (task.state === 'paused' && task.escalation?.question
        ? { question: operatorQuestion(task.escalation.question, task.pause_reason), options: [], sender: 'sre' } : null)
      res.set('Cache-Control', 'no-store').json({
        task: {
          task_id: task.task_id, state: task.state, step: task.step, outcome: task.outcome, timestamps: task.timestamps,
          reviewFix: Boolean(task.product_feedback || task.last_review?.status === 'NEEDS_WORK'),
        },
        telemetry: { ...telemetry, usage },
        events: detail.events.slice(-12),
        sreHistory: readSreHistory(detail),
        overseerHistory,
        actions: eligible,
        prompt,
        prompts,
        inboxUnavailable: items === null,
      })
    }))
    .get('/overseer/tasks/:repo/:taskId/spec', route(async (req, res) => {
      const { task } = await readDetail(config, req.params)
      const path = await localTaskSpec(task)
      const file = path && await readTextCapped(path, maxSpecBytes)
      if (!file || file.truncated) throw httpError(404, 'Spec not available')
      res.set('Cache-Control', 'no-store').type('text/plain').send(file.text)
    }))
    .post('/overseer/tasks/:repo/:taskId/actions', route(async (req, res) => {
      const { action, message = '', choice, since, itemId } = req.body ?? {}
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
          const decisions = decisionItems(items)
          const item = itemId === undefined ? decisions[0] : decisions.find(({ id }) => id === itemId)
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
