import { useState } from 'react'
import { DndContext, useDroppable } from '@dnd-kit/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api.js'
import CaptureBox from './CaptureBox.jsx'
import Card from './Card.jsx'
import DispatchDialog from './DispatchDialog.jsx'
import ReviewDrawer from './ReviewDrawer.jsx'

const columns = [
  ['idea', 'Ideas', ['idea']],
  ['drafting', 'Spec draft', ['drafting']],
  ['review', 'Review', ['review']],
  ['dispatched', 'Dispatched', ['dispatching', 'dispatched', 'blocked']],
]
const draftsKey = ['drafts']

function Column({ id, title, children }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !['idea', 'drafting'].includes(id) })
  return <section ref={setNodeRef} className="column stack" aria-label={title} data-over={isOver ? '' : undefined}>
    <h2>{title}</h2>
    {children}
  </section>
}

export default function Board() {
  const client = useQueryClient()
  const [dialog, setDialog] = useState(null)
  const [error, setError] = useState('')
  const drafts = useQuery({ queryKey: draftsKey, queryFn: ({ signal }) => api('/drafts', { signal }), refetchInterval: 1000 })
  const config = useQuery({ queryKey: ['config'], queryFn: () => api('/config') })
  const cards = drafts.data ?? []
  const snapshot = useQuery({ queryKey: ['snapshot'], queryFn: () => api('/cwf/snapshot'),
    enabled: cards.some(({ cwf_task }) => cwf_task), refetchInterval: 5000 })
  const taskFor = (id) => id && snapshot.data?.tasks.find(({ key }) => key?.endsWith(`/${id}`))
  const repos = config.data?.repos ?? []
  const current = cards.find(({ slug }) => slug === dialog?.slug)

  async function change(slug, action, body, method = 'POST') {
    setError('')
    try {
      const result = await api(`/drafts${slug ? `/${slug}` : ''}${action}`, { method, body })
      await client.cancelQueries({ queryKey: draftsKey })
      client.setQueryData(draftsKey, (data = []) => data.some((card) => card.slug === result.slug)
        ? data.map((card) => card.slug === result.slug ? result : card) : [result, ...data])
      void client.invalidateQueries({ queryKey: draftsKey })
      if (action === '/dispatch') void client.invalidateQueries({ queryKey: ['snapshot'] })
      return result
    } catch (error) {
      setError(error.message)
      throw error
    }
  }

  async function move({ active, over }) {
    const draft = cards.find(({ slug }) => slug === active.id)
    if (!draft) return
    try {
      if (draft.stage === 'idea' && over?.id === 'drafting') await change(draft.slug, '/spec', {})
      if (draft.stage === 'drafting' && over?.id === 'idea') await change(draft.slug, '/spec/cancel', {})
    } catch { /* The board displays request errors. */ }
  }

  return <section className="stack" aria-label="Staging board">
    {drafts.isPending && <p role="status">Loading drafts…</p>}
    {(error || drafts.isError || config.isError) && <p className="error" role="alert">{error || drafts.error?.message || config.error?.message}</p>}
    <DndContext onDragEnd={move}>
      <div className="board">
        {columns.map(([id, title, stages]) => <Column key={id} id={id} title={title}>
          {id === 'idea' && <CaptureBox create={(idea) => change(null, '', { idea })} />}
          {cards.filter(({ stage }) => stages.includes(stage)).map((draft) => <Card key={draft.slug}
            draft={draft} repos={repos} cards={cards} taskFor={taskFor} change={change}
            review={() => setDialog({ slug: draft.slug, type: 'review' })}
            dispatch={() => setDialog({ slug: draft.slug, type: 'dispatch' })} />)}
        </Column>)}
      </div>
    </DndContext>
    {current && dialog.type === 'review' && <ReviewDrawer key={current.slug} draft={current} close={() => setDialog(null)}
      revise={(body) => change(current.slug, '/feedback', body)}
      approve={() => setDialog({ slug: current.slug, type: 'dispatch' })} />}
    {current && dialog.type === 'dispatch' && <DispatchDialog key={current.slug} draft={current} repos={repos}
      close={() => setDialog(null)} submit={(body) => change(current.slug, '/dispatch', body)} />}
  </section>
}
