import { useEffect, useRef, useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { GripVertical, Pencil } from 'lucide-react'
import { Badge, Button, Checkbox, Input, NativeSelect, Textarea } from '../components/ui/index.jsx'
import { isTaskDone, taskFor, taskStatusLabel } from '../lib/cwfSnapshot.js'

export default function Card({ draft, repos, cards, snapshot, change, review, dispatch }) {
  const { slug, stage, repo, mode, title, start_at: startAt } = draft
  const [rename, setRename] = useState(null)
  const [localIdea, setLocalIdea] = useState(null)
  const timer = useRef(null)
  const pendingIdea = useRef(null)
  const save = useRef(Promise.resolve())
  const patch = (body) => change(slug, '', body, 'PATCH')
  const specMode = mode === 'spec-first'
  const specFailed = stage === 'blocked' && draft.error?.startsWith('Spec: ')
  const canDraft = stage === 'idea' && specMode && repo && !startAt
  const editable = !['drafting', 'dispatching', 'dispatched'].includes(stage)
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: slug, disabled: localIdea !== null || (!canDraft && stage !== 'drafting'),
  })
  const unmet = draft.needs.flatMap((id) => {
    const needed = cards.find((card) => card.slug === id)
    const task = taskFor(snapshot, needed?.cwf_task)
    return isTaskDone(task) ? [] : [{ id, needed }]
  })
  const task = taskFor(snapshot, draft.cwf_task)

  function flushIdea() {
    clearTimeout(timer.current)
    const value = pendingIdea.current
    if (value !== null) {
      pendingIdea.current = null
      save.current = save.current.catch(() => {}).then(async () => {
        try {
          await patch({ idea: value })
          setLocalIdea((current) => current === value && pendingIdea.current === null ? null : current)
        } catch (error) {
          pendingIdea.current ??= value
          throw error
        }
      })
      void save.current.catch(() => {})
    }
    return save.current
  }

  useEffect(() => () => { flushIdea() }, [])

  function editIdea(value) {
    setLocalIdea(value)
    pendingIdea.current = value
    clearTimeout(timer.current)
    timer.current = setTimeout(flushIdea, 800)
  }

  async function act(action) {
    try { await flushIdea(); await action() }
    catch { /* The board displays request errors. */ }
  }

  return <article ref={setNodeRef} className="stack draft-card" aria-label={title} data-draft={slug}
    data-dimmed={unmet.length ? '' : undefined} data-dragging={isDragging ? '' : undefined}
    style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}>
    <div className="row spread">
      {rename === null ? <h3>{title}</h3> :
        <form className="row" onSubmit={(event) => {
          event.preventDefault()
          void act(async () => { await patch({ title: rename }); setRename(null) })
        }}>
          <Input aria-label="Title" value={rename} onChange={(event) => setRename(event.target.value)} maxLength={160} required />
          <Button type="submit" disabled={!rename.trim()}>Save</Button>
          <Button onClick={() => setRename(null)}>Cancel</Button>
        </form>}
      {editable && rename === null && <Button onClick={() => setRename(title)} aria-label="Rename"><Pencil size={15} /></Button>}
      {(canDraft || stage === 'drafting') && <Button className="drag-handle" {...attributes} {...listeners} aria-label="Move card"><GripVertical size={16} /></Button>}
    </div>
    {editable ? <Textarea aria-label="Idea" rows={3} maxLength={30_000}
      value={localIdea ?? draft.idea} onChange={(event) => editIdea(event.target.value)} /> : <p className="idea-preview">{draft.idea}</p>}
    {unmet.map(({ id, needed }) => <p className="need" key={id}>
      needs {needed?.title ?? id}{needed?.stage !== 'dispatched' ? ' (not started)' : ''}
    </p>)}
    {editable && cards.length > 1 && <details>
      <summary>Dependencies</summary>
      <div className="stack tight">
        {cards.filter((card) => card.slug !== slug).map((card) => <label key={card.slug} className="row">
          <Checkbox checked={draft.needs.includes(card.slug)} onCheckedChange={(checked) => {
            const needs = checked ? [...draft.needs, card.slug] : draft.needs.filter((id) => id !== card.slug)
            void act(() => patch({ needs }))
          }} />{card.title}
        </label>)}
      </div>
    </details>}
    {stage === 'idea' && !startAt && <>
      <label className="row">Mode
        <NativeSelect className="w-fit" value={mode} onChange={(event) => {
          const mode = event.target.value
          void act(() => patch({ mode }))
        }}>
          <option value="direct">Direct</option>
          <option value="spec-first">Spec-first</option>
        </NativeSelect>
      </label>
      {specMode && <label className="stack tight">Repository
        <NativeSelect value={repo ?? ''} onChange={(event) => {
          const repo = event.target.value || null
          void act(() => patch({ repo }))
        }}>
          <option value="">Select a repo</option>
          {repos.map(({ name }) => <option key={name}>{name}</option>)}
        </NativeSelect>
      </label>}
    </>}
    {startAt && ['idea', 'review'].includes(stage) && <p>Scheduled for {new Date(startAt).toLocaleString()} · {repo}</p>}
    {draft.error && <p className="error" role="alert">{draft.error}</p>}
    <div className="row wrap">
      {['blocked', 'dispatching', 'dispatched'].includes(stage) && <Badge>{stage}</Badge>}
      {stage === 'dispatched' && task && <><Badge>{taskStatusLabel(task)}</Badge>{task.pr && <Badge>PR #{task.pr}</Badge>}</>}
      {stage === 'dispatched' && !task && <span className="muted">Waiting for cwf status</span>}
      {draft.versions.length > 0 && stage !== 'drafting' && <Button onClick={() => void act(review)}>Review spec</Button>}
      {canDraft && <Button variant="primary" onClick={() => void act(() => change(slug, '/spec', {}))}>Draft spec</Button>}
      {stage === 'drafting' && <><span role="status">Drafting…</span><Button onClick={() => void act(() => change(slug, '/spec/cancel', {}))}>Cancel drafting</Button></>}
      {stage === 'idea' && !specMode && !startAt && <Button variant="primary" onClick={() => void act(dispatch)}>Dispatch</Button>}
      {startAt && ['idea', 'review'].includes(stage) && <Button onClick={() => void act(() => patch({ start_at: null }))}>Cancel scheduled start</Button>}
      {stage === 'blocked' && <Button onClick={() => void act(() => specFailed
        ? change(slug, '/spec', {}) : repo ? change(slug, '/dispatch', {}) : dispatch())}>Retry</Button>}
    </div>
  </article>
}
