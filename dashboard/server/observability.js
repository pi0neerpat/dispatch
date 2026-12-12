import { open, readdir, readlink, realpath, stat } from 'node:fs/promises'
import { readSessionEvents } from './sessionUsage.js'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { cwfEnv, httpError, run } from './process.js'

const CLI_TIMEOUT = 5000
const MAX_EVENTS = 400
const MAX_RESULTS = 50
const MAX_SRE_FILES = 20
const SELF_FIX_LIMIT_24H = 3
const SRE_STEPS = new Set(['sre', 'sre_gate', 'sre_deploy'])
// Matches vibe-overlay/cwf/cfw_collect.py CLEARABLE_STATES so archived workflows stay in sync.
const CLEARABLE_STATES = new Set(['merged', 'done', 'cancelled', 'terminal', 'cleanup'])

const validSegment = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200
  && value !== '.' && value !== '..' && !/[/\\\0]/.test(value)

const within = (root, target) => {
  const rel = relative(root, target)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export async function readTextCapped(path, maxBytes = 65_536) {
  let handle
  try {
    handle = await open(path, 'r')
    const info = await handle.stat()
    if (!info.isFile()) return null
    const length = Math.min(info.size, maxBytes)
    const buf = Buffer.alloc(length)
    await handle.read(buf, 0, length, 0)
    return { text: buf.toString('utf8'), truncated: info.size > maxBytes, bytes: info.size, mtime: info.mtime.toISOString() }
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  } finally { await handle?.close() }
}

async function readTail(path, maxBytes = 65_536, maxLines = 25) {
  let handle
  try {
    handle = await open(path, 'r')
    const info = await handle.stat()
    if (!info.isFile()) return null
    const length = Math.min(info.size, maxBytes)
    const offset = Math.max(0, info.size - length)
    const buf = Buffer.alloc(length)
    await handle.read(buf, 0, length, offset)
    let lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean)
    if (offset > 0 && lines.length > 1) lines = lines.slice(1)
    return { exists: true, bytes: info.size, updatedAt: info.mtime.toISOString(), tail: lines.slice(-maxLines) }
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false, bytes: 0, updatedAt: null, tail: [] }
    throw error
  } finally { await handle?.close() }
}

export async function readJsonFile(path, maxBytes = 262_144) {
  const file = await readTextCapped(path, maxBytes)
  if (!file) return null
  try { return JSON.parse(file.text) } catch { return null }
}

export async function readJsonlTail(path, limit = 50, maxBytes = 524_288) {
  const file = await readTail(path, maxBytes, limit * 2)
  if (!file?.exists) return []
  const items = []
  for (const line of file.tail) {
    try { const parsed = JSON.parse(line); if (parsed && typeof parsed === 'object') items.push(parsed) } catch { /* ignore partial/corrupt line */ }
  }
  return items.slice(-limit)
}

async function runCliText(config, args) {
  try { return (await run(config.cwfBin, args, { env: cwfEnv(config), timeout: CLI_TIMEOUT })).stdout }
  catch { return null }
}

async function runCliJson(config, args) {
  const stdout = await runCliText(config, args)
  if (!stdout) return null
  try { return JSON.parse(stdout) } catch { return null }
}

export function parseStepins(text, since) {
  if (!text) return null
  const rows = []
  let total = null
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s{2}([a-z0-9_]+)\s+(\d+)\s*$/i.exec(line)
    if (!match) continue
    if (match[1] === 'total') total = Number(match[2])
    else rows.push({ cause: match[1], count: Number(match[2]) })
  }
  return { since, rows, total: total ?? rows.reduce((sum, r) => sum + r.count, 0) }
}

export async function readTaskDetail(config, repoKey, taskId, { includeSessionUsage = false } = {}) {
  if (!validSegment(repoKey) || !validSegment(taskId)) throw httpError(400, 'Invalid task identifier')
  const workflowsRoot = await realpath(resolve(config.cwfStateRoot, 'workflows')).catch(() => null)
  if (!workflowsRoot) throw httpError(404, 'Task not found')
  const candidate = resolve(workflowsRoot, repoKey, taskId)
  let taskDir
  try { taskDir = await realpath(candidate) } catch { throw httpError(404, 'Task not found') }
  if (!within(workflowsRoot, taskDir)) throw httpError(400, 'Invalid task identifier')

  const task = await readJsonFile(join(taskDir, 'task.json'))
  if (!task || typeof task !== 'object' || Array.isArray(task)) throw httpError(404, 'Task not found')

  const [watcherConfig, events, entries, resultNames, sreNames, sessionEvents] = await Promise.all([
    readJsonFile(join(taskDir, 'watcher-config.json')),
    readJsonlTail(join(taskDir, 'events.jsonl'), MAX_EVENTS),
    readdir(taskDir).catch(() => []),
    readdir(join(taskDir, 'results')).catch(() => []),
    readdir(join(taskDir, 'sre')).catch(() => []),
    includeSessionUsage ? readSessionEvents(join(taskDir, 'events.jsonl')) : null,
  ])

  const results = (await Promise.all(resultNames
    .filter((name) => name.endsWith('.json'))
    .slice(0, includeSessionUsage ? resultNames.length : MAX_RESULTS)
    .map(async (name) => {
      const data = await readJsonFile(join(taskDir, 'results', name), 65_536)
      return data && typeof data === 'object' ? { file: name, ...data } : null
    }))).filter(Boolean).sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))

  const pkgFiles = await Promise.all(entries
    .filter((name) => /^review-package-.*\.md$/.test(name))
    .map(async (name) => ({ name, info: await stat(join(taskDir, name)).catch(() => null) })))
  pkgFiles.sort((a, b) => (b.info?.mtimeMs ?? 0) - (a.info?.mtimeMs ?? 0))
  let reviewPackage = null
  if (pkgFiles[0]?.info?.isFile()) {
    const file = await readTextCapped(join(taskDir, pkgFiles[0].name), 131_072)
    if (file) reviewPackage = { name: pkgFiles[0].name, content: file.text, truncated: file.truncated }
  }

  const sreArtifacts = (await Promise.all(sreNames
    .filter((name) => /\.(json|log|md|txt)$/.test(name))
    .slice(0, MAX_SRE_FILES)
    .map(async (name) => {
      const full = join(taskDir, 'sre', name)
      const file = await readTextCapped(full, 32_768)
      if (!file) return null
      if (name.endsWith('.json')) {
        try { return { name, kind: 'json', data: JSON.parse(file.text), truncated: file.truncated } }
        catch { return { name, kind: 'text', text: file.text, truncated: file.truncated } }
      }
      return { name, kind: 'text', text: file.text, truncated: file.truncated }
    }))).filter(Boolean)

  return { key: `${repoKey}/${taskId}`, repo_key: repoKey, task_id: taskId, task, watcherConfig, events, results, reviewPackage, sreArtifacts,
    ...(includeSessionUsage ? { sessionEvents } : {}) }
}

async function readReleases(shareRoot) {
  const base = resolve(shareRoot)
  const linkTarget = async (name) => {
    try { return basename(await readlink(join(base, name))) } catch { return null }
  }
  const [current, lkg, dirs] = await Promise.all([
    linkTarget('current'),
    linkTarget('lkg'),
    readdir(join(base, 'releases'), { withFileTypes: true }).catch(() => []),
  ])
  const entries = (await Promise.all(dirs
    .filter((d) => d.isDirectory())
    .map(async (d) => {
      const info = await stat(join(base, 'releases', d.name)).catch(() => null)
      return info ? { sha: d.name, updatedAt: info.mtime.toISOString() } : null
    }))).filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return { current, lkg, staged: entries }
}

export async function readSystem(config) {
  const workflows = resolve(config.cwfStateRoot, 'workflows')
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)

  const [
    health, defaults, repos, telemetryRaw, stepinsRaw, driftRaw,
    kernelState, kernelEvents, supervisorHeartbeat, codexCooldowns,
    sreSelfFixes, runbookFile, weeklyRetroFile, hookErrors, needsHuman,
    releases, repoDefaults,
  ] = await Promise.all([
    runCliJson(config, ['health', '--json']),
    runCliJson(config, ['defaults', '--json']),
    runCliJson(config, ['repo', 'list', '--json']),
    runCliJson(config, ['telemetry', '--limit', '50', '--json']),
    runCliText(config, ['stepins', '--since', since]),
    runCliText(config, ['drift', 'status']),
    readJsonFile(join(workflows, 'kernel', 'state.json')),
    readJsonlTail(join(workflows, 'kernel', 'events.jsonl'), 30),
    readJsonFile(join(workflows, 'supervisor-heartbeat.json')),
    readJsonFile(join(workflows, 'codex-cooldowns.json')),
    readJsonlTail(join(workflows, 'sre-self-fixes.jsonl'), 30),
    readTextCapped(join(workflows, 'runbook.md'), 32_768),
    readTextCapped(join(workflows, 'weekly-retro.txt'), 16_384),
    readTail(join(workflows, 'hook-errors.log'), 65_536, 20),
    readTail(join(workflows, 'needs-human.log'), 65_536, 20),
    readReleases(config.cwfShareRoot ?? '~/.local/share/clauffice'),
    Promise.all(config.repos.map(async ({ name, path, color }) => ({
      name, color,
      defaults: await runCliJson(config, ['defaults', '--repo-dir', path, '--json']),
    }))),
  ])

  const cutoff24h = Date.now() - 86_400_000
  const selfFixes24h = countRecentSelfFixes(sreSelfFixes, cutoff24h)

  return {
    health: health && typeof health === 'object' && !Array.isArray(health) ? health : null,
    defaults: defaults && typeof defaults === 'object' && !Array.isArray(defaults) ? defaults : null,
    repos: repos && typeof repos === 'object' && !Array.isArray(repos) ? repos : null,
    telemetry: Array.isArray(telemetryRaw) ? telemetryRaw : [],
    stepins: parseStepins(stepinsRaw, since),
    drift: driftRaw ? driftRaw.trim() : '',
    kernel: { state: kernelState, events: kernelEvents },
    supervisorHeartbeat,
    codexCooldowns: codexCooldowns && typeof codexCooldowns === 'object' ? codexCooldowns : {},
    sre: {
      selfFixes: sreSelfFixes,
      selfFixes24h,
      selfFixLimit24h: SELF_FIX_LIMIT_24H,
      haltedByRollback: Boolean(health?.last_rollback || kernelState?.last_rollback),
      runbook: runbookFile ? { text: runbookFile.text, truncated: runbookFile.truncated, updatedAt: runbookFile.mtime } : null,
    },
    weeklyRetro: weeklyRetroFile ? { text: weeklyRetroFile.text, updatedAt: weeklyRetroFile.mtime } : null,
    logs: { hookErrors, needsHuman },
    releases,
    repoDefaults,
  }
}

function countRecentSelfFixes(entries, cutoffMs = Date.now() - 86_400_000) {
  return entries.filter((entry) => {
    const t = Date.parse(entry.at || entry.merged_at || '')
    return Number.isFinite(t) && t >= cutoffMs
  }).length
}

const artifactNames = (list) => Array.isArray(list)
  ? list.filter((p) => typeof p === 'string' && p.trim()).map((p) => basename(p))
  : []

function durationMs(startIso, endIso) {
  const s = Date.parse(startIso || '')
  const e = Date.parse(endIso || '')
  return Number.isFinite(s) && Number.isFinite(e) && e >= s ? e - s : null
}

function parseTsMs(iso) {
  const t = Date.parse(iso || '')
  return Number.isFinite(t) ? t : null
}

function sortReverseChrono(items, getIso) {
  return items
    .map((item, seq) => ({ item, seq, ts: parseTsMs(getIso(item)) }))
    .sort((a, b) => {
      if (a.ts !== null && b.ts !== null && b.ts !== a.ts) return b.ts - a.ts
      if (a.ts !== null && b.ts === null) return -1
      if (a.ts === null && b.ts !== null) return 1
      return b.seq - a.seq
    })
    .map(({ item }) => item)
}

async function readClearedKeys(clearedPath) {
  if (!clearedPath) return new Set()
  const data = await readJsonFile(clearedPath, 524_288)
  const keys = Array.isArray(data?.keys) ? data.keys : []
  return new Set(keys.filter((k) => typeof k === 'string'))
}

export function buildWorkflowSre(repoKey, taskId, task, events, results) {
  const resultsBySession = new Map()
  const orphanResults = []
  for (const r of results) {
    if (!SRE_STEPS.has(r.step)) continue
    if (r.session_id) resultsBySession.set(r.session_id, r)
    else orphanResults.push(r)
  }

  const interventions = []
  const bySession = new Map()
  const anomalies = []
  let currentAnomaly = task.sre_anomaly
    ? { reason: task.sre_anomaly.reason || 'unknown', detail: task.sre_anomaly.detail || '', resumeStep: task.sre_anomaly.resume_step || null, at: null }
    : null

  for (const ev of events) {
    if (ev.type === 'v2_anomaly') {
      currentAnomaly = {
        reason: ev.reason || 'unknown',
        detail: ev.detail || '',
        resumeStep: ev.resume_step || null,
        at: ev.at || null,
      }
      anomalies.push({ ...currentAnomaly })
    } else if (ev.type === 'session_start' && SRE_STEPS.has(ev.phase)) {
      const res = ev.session_id ? resultsBySession.get(ev.session_id) : null
      const item = {
        sessionId: ev.session_id || null,
        step: ev.phase,
        at: ev.at || currentAnomaly?.at || null,
        endedAt: res?.at || null,
        durationMs: null,
        harness: ev.harness || null,
        model: ev.model || null,
        reason: currentAnomaly?.reason || null,
        detail: currentAnomaly?.detail || '',
        resumeStep: currentAnomaly?.resumeStep || null,
        status: res?.status || null,
        summary: res?.summary || '',
        pr: typeof res?.pr === 'number' ? res.pr : null,
        prUrl: null,
        sha: res?.merged_sha || res?.head_sha || null,
        lesson: res?.lesson || null,
        artifacts: artifactNames(res?.artifacts),
      }
      interventions.push(item)
      if (item.sessionId) bySession.set(item.sessionId, item)
    } else if (ev.type === 'session_end' && SRE_STEPS.has(ev.phase)) {
      const item = (ev.session_id && bySession.get(ev.session_id))
        || [...interventions].reverse().find((i) => i.step === ev.phase && !i.endedAt)
      if (item) {
        if (ev.at) item.endedAt = ev.at
        item.durationMs = durationMs(item.at, item.endedAt)
      }
    } else if (ev.type === 'sre_outcome') {
      const last = interventions[interventions.length - 1]
      const isDeployFail = typeof ev.status === 'string' && ev.status.startsWith('sre_deploy_')
      if (last && !isDeployFail && (!last.status || ev.status === 'SELF_FIX_MERGED')) {
        last.status = ev.status || 'unknown'
        if (!last.summary && ev.summary) last.summary = ev.summary
        if (!last.endedAt && ev.at) {
          last.endedAt = ev.at
          last.durationMs = durationMs(last.at, last.endedAt)
        }
        if (last.artifacts.length === 0) last.artifacts = artifactNames(ev.artifacts)
      } else if (isDeployFail || !last) {
        interventions.push({
          sessionId: null,
          step: isDeployFail ? 'sre_deploy' : 'sre',
          at: ev.at || currentAnomaly?.at || null,
          endedAt: ev.at || null,
          durationMs: null,
          harness: null,
          model: null,
          reason: currentAnomaly?.reason || null,
          detail: currentAnomaly?.detail || '',
          resumeStep: currentAnomaly?.resumeStep || null,
          status: ev.status || 'unknown',
          summary: ev.summary || '',
          pr: null,
          prUrl: null,
          sha: null,
          lesson: null,
          artifacts: artifactNames(ev.artifacts),
        })
      }
    } else if (ev.type === 'sre_self_fix_merged') {
      const last = interventions[interventions.length - 1]
      if (last) {
        if (ev.sha) last.sha = ev.sha
        if (ev.pr_url) last.prUrl = ev.pr_url
      }
    } else if (ev.type === 'sre_deploy_promoted') {
      interventions.push({
        sessionId: null,
        step: 'sre_deploy',
        at: ev.at || null,
        endedAt: ev.at || null,
        durationMs: null,
        harness: null,
        model: null,
        reason: currentAnomaly?.reason || null,
        detail: currentAnomaly?.detail || '',
        resumeStep: currentAnomaly?.resumeStep || null,
        status: 'DEPLOY_PROMOTED',
        summary: ev.sha ? `Layer 0 promoted ${ev.sha.slice(0, 7)}` : 'Layer 0 deploy promoted',
        pr: null,
        prUrl: null,
        sha: ev.sha || null,
        lesson: null,
        artifacts: [],
      })
    }
  }

  // Backfill from task.sre_attempts if events.jsonl was missing or truncated
  for (const att of (Array.isArray(task.sre_attempts) ? task.sre_attempts : [])) {
    if (att.session_id && bySession.has(att.session_id)) {
      const existing = bySession.get(att.session_id)
      if (!existing.reason && att.reason) existing.reason = att.reason
      if (!existing.detail && att.detail) existing.detail = att.detail
      if (!existing.status && att.status) existing.status = att.status
      if (!existing.summary && att.summary) existing.summary = att.summary
      continue
    }
    const item = {
      sessionId: att.session_id || null,
      step: 'sre',
      at: att.started_at || null,
      endedAt: null,
      durationMs: null,
      harness: null,
      model: null,
      reason: att.reason || currentAnomaly?.reason || null,
      detail: att.detail || currentAnomaly?.detail || '',
      resumeStep: att.resume_step || null,
      status: att.status || null,
      summary: att.summary || '',
      pr: null,
      prUrl: null,
      sha: null,
      lesson: null,
      artifacts: artifactNames(att.artifacts),
    }
    interventions.push(item)
    if (item.sessionId) bySession.set(item.sessionId, item)
  }

  for (const r of [...resultsBySession.values(), ...orphanResults]) {
    if (r.session_id && bySession.has(r.session_id)) continue
    interventions.push({
      sessionId: r.session_id || null,
      step: r.step,
      at: r.at || null,
      endedAt: r.at || null,
      durationMs: null,
      harness: null,
      model: null,
      reason: currentAnomaly?.reason || null,
      detail: currentAnomaly?.detail || '',
      resumeStep: currentAnomaly?.resumeStep || null,
      status: r.status || null,
      summary: r.summary || '',
      pr: typeof r.pr === 'number' ? r.pr : null,
      prUrl: null,
      sha: r.merged_sha || r.head_sha || null,
      lesson: r.lesson || null,
      artifacts: artifactNames(r.artifacts),
    })
  }

  const session = task.session && typeof task.session === 'object' ? task.session : null
  const activeSre = task.state === 'active' && SRE_STEPS.has(task.step) ? {
    step: task.step,
    reason: task.sre_anomaly?.reason || currentAnomaly?.reason || null,
    detail: task.sre_anomaly?.detail || currentAnomaly?.detail || '',
    resumeStep: task.sre_anomaly?.resume_step || currentAnomaly?.resumeStep || null,
    startedAt: (session?.step === task.step && !session.ended ? session.started_at : null)
      || task.sre_deploy?.at || currentAnomaly?.at || task.timestamps?.updated || null,
    harness: session?.step === task.step ? session.harness || null : null,
    model: session?.step === task.step ? session.model || null : null,
    sessionId: session?.step === task.step ? session.id || null : null,
    deploySha: task.sre_deploy?.sha || null,
    prUrl: task.sre_deploy?.pr_url || null,
  } : null

  if (activeSre?.sessionId && bySession.has(activeSre.sessionId)) {
    const running = bySession.get(activeSre.sessionId)
    if (!running.status) running.status = 'IN_PROGRESS'
  }

  if (!activeSre && interventions.length === 0 && anomalies.length === 0) return null

  const issues = anomalies.length > 0 ? anomalies : (() => {
    const seen = new Set()
    const list = []
    for (const src of [...interventions, ...(activeSre ? [activeSre] : [])]) {
      if (!src.reason) continue
      const key = `${src.reason}\0${src.detail || ''}`
      if (seen.has(key)) continue
      seen.add(key)
      list.push({ reason: src.reason, detail: src.detail || '', resumeStep: src.resumeStep || null, at: src.at || src.startedAt || null })
    }
    return list
  })()

  const sortedInterventions = sortReverseChrono(interventions, (it) => it.at || it.endedAt)
  const sortedIssues = sortReverseChrono(issues, (iss) => iss.at)

  const lastSreAt = [
    ...sortedInterventions.map((it) => it.endedAt || it.at),
    activeSre?.startedAt,
    ...sortedIssues.map((iss) => iss.at),
  ].filter(Boolean).sort((a, b) => (parseTsMs(b) ?? -Infinity) - (parseTsMs(a) ?? -Infinity))[0]
    || task.timestamps?.updated
    || null

  return {
    key: `${repoKey}/${taskId}`,
    repo_key: repoKey,
    repo: task.repo || repoKey.replace(/__/g, '/'),
    task_id: task.task_id || taskId,
    branch: task.branch || null,
    pr: typeof task.pr === 'number' ? task.pr : null,
    state: task.state || 'unknown',
    step: task.step || null,
    outcome: task.outcome || null,
    pauseReason: task.pause_reason || null,
    escalationQuestion: task.escalation?.question || null,
    strikes: Number.isInteger(task.sre_strikes) ? task.sre_strikes : 0,
    maxStrikes: 3,
    updatedAt: task.timestamps?.updated || lastSreAt,
    lastSreAt,
    activeSre,
    issues: sortedIssues,
    interventions: sortedInterventions,
  }
}

export async function readSreOverview(config) {
  const empty = {
    summary: {
      workflows: 0, active: 0, paused: 0, archived: 0, wakes: 0, interventions: 0,
      selfFixes24h: 0, selfFixLimit24h: SELF_FIX_LIMIT_24H, issues: [], outcomes: [],
    },
    workflows: [],
  }
  const workflowsRoot = await realpath(resolve(config.cwfStateRoot, 'workflows')).catch(() => null)
  if (!workflowsRoot) return empty

  const [repoDirs, sreSelfFixes, clearedKeys] = await Promise.all([
    readdir(workflowsRoot, { withFileTypes: true }).catch(() => []),
    readJsonlTail(join(workflowsRoot, 'sre-self-fixes.jsonl'), 30),
    readClearedKeys(config.clearedFile),
  ])

  const taskDirs = []
  await Promise.all(repoDirs.filter((d) => d.isDirectory() && validSegment(d.name) && !d.name.startsWith('.')).map(async (repoDir) => {
    const entries = await readdir(join(workflowsRoot, repoDir.name), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.isDirectory() && validSegment(entry.name) && !entry.name.startsWith('.')) {
        taskDirs.push({ repoKey: repoDir.name, taskId: entry.name, dir: join(workflowsRoot, repoDir.name, entry.name) })
      }
    }
  }))

  const workflows = (await Promise.all(taskDirs.map(async ({ repoKey, taskId, dir }) => {
    const task = await readJsonFile(join(dir, 'task.json'))
    if (!task || typeof task !== 'object' || Array.isArray(task)) return null
    const hasTaskSre = task.engine === 'v2' || SRE_STEPS.has(task.step) || Boolean(task.sre_anomaly)
      || Boolean(task.sre_deploy) || (Array.isArray(task.sre_attempts) && task.sre_attempts.length > 0)
      || (task.sre_strikes > 0)
    if (!hasTaskSre) {
      const sreDir = await stat(join(dir, 'sre')).catch(() => null)
      if (!sreDir?.isDirectory()) return null
    }
    const [events, resultNames] = await Promise.all([
      readJsonlTail(join(dir, 'events.jsonl'), MAX_EVENTS),
      readdir(join(dir, 'results')).catch(() => []),
    ])
    const sreIds = new Set(events.filter((e) => SRE_STEPS.has(e.phase) && e.session_id).map((e) => `${e.session_id}.json`))
    const prioritized = [...resultNames.filter((n) => sreIds.has(n)), ...resultNames.filter((n) => n.endsWith('.json') && !sreIds.has(n))]
    const results = (await Promise.all(prioritized
      .slice(0, MAX_RESULTS)
      .map(async (name) => {
        const data = await readJsonFile(join(dir, 'results', name), 65_536)
        return data && typeof data === 'object' ? data : null
      }))).filter(Boolean).sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
    const wf = buildWorkflowSre(repoKey, taskId, task, events, results)
    return wf ? { ...wf, archived: clearedKeys.has(wf.key) && CLEARABLE_STATES.has(wf.state) } : null
  }))).filter(Boolean)

  const rank = (wf) => wf.archived ? 4
    : wf.activeSre ? 0
    : (wf.state === 'paused' || wf.state === 'blocked') ? 1
    : (wf.state === 'active' || wf.state === 'ready_for_human') ? 2 : 3
  workflows.sort((a, b) => rank(a) - rank(b)
    || String(b.lastSreAt || b.updatedAt || '').localeCompare(String(a.lastSreAt || a.updatedAt || '')))

  const issueCounts = new Map()
  const outcomeCounts = new Map()
  let wakes = 0
  let interventionCount = 0
  for (const wf of workflows) {
    wakes += wf.issues.length
    interventionCount += wf.interventions.length
    for (const iss of wf.issues) {
      if (iss.reason) issueCounts.set(iss.reason, (issueCounts.get(iss.reason) ?? 0) + 1)
    }
    for (const it of wf.interventions) {
      const st = it.status || 'unknown'
      outcomeCounts.set(st, (outcomeCounts.get(st) ?? 0) + 1)
    }
  }
  const sortCounts = (map, keyName) => [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, count]) => ({ [keyName]: k, count }))

  return {
    summary: {
      workflows: workflows.length,
      active: workflows.filter((wf) => Boolean(wf.activeSre)).length,
      paused: workflows.filter((wf) => wf.state === 'paused' || wf.state === 'blocked').length,
      archived: workflows.filter((wf) => wf.archived).length,
      wakes,
      interventions: interventionCount,
      selfFixes24h: countRecentSelfFixes(sreSelfFixes),
      selfFixLimit24h: SELF_FIX_LIMIT_24H,
      issues: sortCounts(issueCounts, 'reason'),
      outcomes: sortCounts(outcomeCounts, 'status'),
    },
    workflows,
  }
}
