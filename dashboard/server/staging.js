import { Router } from 'express'
import { dispatchBlocked } from './dispatch.js'
import { httpError, route } from './process.js'

function body(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) {
    throw httpError(400, 'Invalid or unknown fields')
  }
  return value
}
function text(value, limit, required = true) {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) throw httpError(400, 'Invalid text')
  return value
}

export function router(config, drafts, generateTitle, draftSpec, dispatch) {
  const r = Router()
  const card = (draft) => ({ ...draft, versions: drafts.versions(draft.slug) })
  const repo = (name, nullable = false) => {
    if (!(nullable && name === null) && !config.repos.some((r) => r.name === name)) throw httpError(400, 'Unknown repo')
    return name
  }
  r.get('/drafts', route((_req, res) => res.json(drafts.list().map(card))))
  r.post('/drafts', route((req, res) => {
    const { idea } = body(req.body, ['idea'])
    const draft = drafts.create(text(idea, 30_000))
    res.status(201).json(card(draft))
    void generateTitle(draft).catch(console.error)
  }))
  r.patch('/drafts/:slug', route((req, res) => {
    const { slug } = req.params
    const patch = body(req.body, ['idea', 'title', 'mode', 'repo', 'needs', 'start_at'])
    const rename = 'title' in patch
    const draft = drafts.get(slug)
    if (['drafting', 'dispatching', 'dispatched'].includes(draft.stage)) throw httpError(409, 'This draft cannot be edited now')
    if ('idea' in patch) text(patch.idea, 30_000, false)
    if (rename) patch.title_locked = true
    if ('title' in patch) patch.title = text(patch.title, 160).replace(/\s+/g, ' ').trim()
    if ('mode' in patch && (!['direct', 'spec-first'].includes(patch.mode) || draft.stage !== 'idea' || draft.start_at)) {
      throw httpError(400, 'Mode can only change on an unscheduled idea')
    }
    if ('repo' in patch) {
      if (draft.stage !== 'idea' || draft.start_at) throw httpError(409, 'Repo can only change on an unscheduled idea')
      repo(patch.repo, true)
    }
    if ('needs' in patch) {
      if (!Array.isArray(patch.needs) || patch.needs.length > 100 || patch.needs.some((id) => typeof id !== 'string' || id === slug)) throw httpError(400, 'Invalid dependencies')
      for (const id of patch.needs) { try { drafts.get(id) } catch (error) { if (error.status === 404) throw httpError(400, 'Unknown dependency'); throw error } }
      patch.needs = [...new Set(patch.needs)]
    }
    if ('start_at' in patch && patch.start_at !== null) throw httpError(400, 'Use dispatch to schedule a start')
    res.json(card(drafts.update(slug, patch)))
  }))
  r.get('/drafts/:slug/specs/:v', route((req, res) => {
    if (!/^[1-9]\d*$/.test(req.params.v)) throw httpError(404, 'Spec not found')
    res.type('text/plain').send(drafts.read(req.params.slug, `spec-v${req.params.v}.md`))
  }))
  r.post('/drafts/:slug/spec', route((req, res) => res.status(202).json(card(draftSpec.start(req.params.slug)))))
  r.post('/drafts/:slug/spec/cancel', route((req, res) => res.json(card(draftSpec.cancel(req.params.slug)))))
  r.post('/drafts/:slug/feedback', route((req, res) => {
    const { comments, note } = body(req.body, ['comments', 'note'])
    if (!Array.isArray(comments) || comments.length > 50) throw httpError(400, 'Invalid comments')
    for (const comment of comments) {
      body(comment, ['quote', 'text'])
      text(comment.quote, 8000)
      text(comment.text, 4000)
    }
    text(note, 12_000, false)
    if (!note.trim() && !comments.length) throw httpError(400, 'Add feedback first')
    res.status(202).json(card(draftSpec.start(req.params.slug, { comments, note })))
  }))
  r.post('/drafts/:slug/dispatch', route(async (req, res) => {
    const { repo: name, start_at } = body(req.body, ['repo', 'start_at'])
    if (name !== undefined || !dispatchBlocked(drafts.get(req.params.slug))) repo(name)
    if (start_at != null && (typeof start_at !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(start_at) || !Number.isFinite(Date.parse(start_at)))) throw httpError(400, 'Invalid start time')
    res.json(card(await dispatch(req.params.slug, { repo: name, start_at })))
  }))
  return r
}
