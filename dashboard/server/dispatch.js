import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, linkSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { taskFor } from '../src/lib/cwfSnapshot.js'
import { localDate } from './drafts.js'
import { cwfEnv, failure, httpError, run } from './process.js'

export const dispatchBlocked = (draft) => draft.stage === 'blocked' && !draft.error?.startsWith('Spec: ')
export const dispatchReady = (draft, spec = '') => draft.mode === 'direct' ? draft.stage === 'idea'
  : draft.stage === 'review' || (draft.stage === 'idea' && !!spec.trim())
const titleSlug = (title) => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'idea'
const specPath = (repo, draft, date) => join(repo.path, 'plans', `${date}-${titleSlug(draft.title)}-spec.md`)

function writeSpec(path, text) {
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: 'wx' })
    try { linkSync(temp, path) }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (readFileSync(path, 'utf8') !== text) throw new Error('A different spec already uses this filename; rename this card before retrying')
    }
  } finally { rmSync(temp, { force: true }) }
}

export function dispatcher(config, drafts, readSnapshot, now = () => new Date()) {
  const getRepo = (name) => config.repos.find((repo) => repo.name === name)
  const appendActivity = (draft, date) => appendFileSync(join(config.root, 'activity-log.md'),
    `\n- ${date} dispatched ${JSON.stringify(draft.title)} → ${draft.repo}\n`)
  const finish = (draft, path, date) => {
    const entry = `- ${date} dispatched ${JSON.stringify(draft.title)} → ${draft.repo}`
    try {
      if (!readFileSync(join(config.root, 'activity-log.md'), 'utf8').split('\n').includes(entry)) appendActivity(draft, date)
    } catch (error) { if (error.code === 'ENOENT') appendActivity(draft, date); else throw error }
    return drafts.update(draft.slug, { stage: 'dispatched', spec_path: path, error: null })
  }

  async function dispatch(slug, { repo: name, start_at } = {}) {
    const draft = drafts.get(slug)
    const retry = dispatchBlocked(draft)
    const repo = getRepo(name ?? draft.repo)
    if (!repo) throw httpError(400, 'Select a repo')
    if (!dispatchReady(draft, drafts.spec(slug)) && !retry) throw httpError(409, 'Draft is not ready to dispatch')
    if (retry && draft.cwf_task && repo.name !== draft.repo) throw httpError(409, 'Retry in the original repo')
    if (start_at && Date.parse(start_at) > now().getTime()) {
      if (retry) throw httpError(409, 'Retry a blocked dispatch now')
      return drafts.update(slug, { repo: repo.name, start_at })
    }
    const lock = drafts.path(slug, '.dispatch.lock')
    try {
      const fd = openSync(lock, 'wx', 0o600)
      try { writeFileSync(fd, String(process.pid)) } finally { closeSync(fd) }
    } catch (error) { if (error.code === 'EEXIST') throw httpError(409, 'Dispatch already in progress'); throw error }
    const cwf_task = `dispatch-${slug}`
    try {
      drafts.update(slug, { stage: 'dispatching', repo: repo.name, start_at: start_at ?? null, error: null })
      if (retry && draft.cwf_task) {
        const existing = taskFor(await readSnapshot(), cwf_task)
        if (existing) return finish(draft, draft.spec_path || existing.spec_path || null, localDate(now()).slice(0, 10))
      }
      const date = localDate(now()).slice(0, 10)
      const path = specPath(repo, draft, date)
      const text = draft.mode === 'direct' ? `${draft.idea}\n` : drafts.spec(slug)
      if (!text.trim()) throw new Error('The spec is empty')
      mkdirSync(join(repo.path, 'plans'), { recursive: true })
      writeSpec(path, text)
      const active = drafts.update(slug, { cwf_task, spec_path: path })
      // CWF v2 defaults to engine=v2 and inherits codex_home/phase_harness from `cwf repo`.
      await run(config.cwfBin, ['init', '--repo-dir', repo.path, '--spec', path, '--task-id', cwf_task,
        '--reviewer', 'cubic', '--start', ...(repo.cwfInit ?? [])], { cwd: repo.path, env: cwfEnv(config) })
      return finish(active, path, date)
    } catch (error) {
      return drafts.update(slug, { stage: 'blocked', error: `Dispatch: ${failure(error)}` })
    } finally { rmSync(lock, { force: true }) }
  }

  async function recover() {
    let current
    for (const draft of drafts.list()) {
      const lock = drafts.path(draft.slug, '.dispatch.lock')
      try {
        const pid = Number(readFileSync(lock, 'utf8'))
        if (Number.isInteger(pid) && pid > 0) {
          try { process.kill(pid, 0); continue }
          catch (error) { if (error.code !== 'ESRCH') throw error }
        }
        rmSync(lock, { force: true })
      } catch (error) { if (error.code !== 'ENOENT') throw error }
      if (draft.stage === 'drafting') drafts.update(draft.slug, { stage: drafts.spec(draft.slug).trim() ? 'review' : 'idea', error: null })
      if (draft.stage !== 'dispatching') continue
      current ??= await readSnapshot().catch(() => ({}))
      const task = taskFor(current, draft.cwf_task)
      if (task) drafts.update(draft.slug, { stage: 'dispatched', spec_path: draft.spec_path || task.spec_path || null, error: null })
      else drafts.update(draft.slug, { stage: 'blocked', error: 'interrupted' })
    }
  }
  return { dispatch, recover }
}
