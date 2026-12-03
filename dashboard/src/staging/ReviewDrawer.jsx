import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api } from '../lib/api.js'
import { Button, Modal, NativeSelect, Textarea } from '../components/ui/index.jsx'
import InlineComments from './InlineComments.jsx'

export default function ReviewDrawer({ draft, close, revise, approve }) {
  const latest = draft.versions[0]
  const [version, setVersion] = useState(latest)
  const [selection, setSelection] = useState('')
  const [comments, setComments] = useState([])
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const spec = useQuery({ queryKey: ['spec', draft.slug, version],
    queryFn: ({ signal }) => api(`/drafts/${draft.slug}/specs/${version}`, { text: true, signal }), staleTime: Infinity })
  const canReview = version === latest && draft.stage === 'review' && !draft.start_at

  function select(event) {
    const selection = window.getSelection()
    const article = event.currentTarget
    setSelection(canReview && article.contains(selection?.anchorNode) && article.contains(selection?.focusNode)
      ? selection.toString().trim().slice(0, 8000) : '')
  }

  async function requestChanges() {
    setPending(true)
    setError('')
    try { await revise({ comments, note }); close() }
    catch (error) { setError(error.message) }
    finally { setPending(false) }
  }

  return <Modal open drawer onOpenChange={(open) => { if (!open) close() }} title={draft.title} description="Review the spec and its earlier versions.">
    <div className="review-grid">
      <div className="stack">
        <label className="row">Version
          <NativeSelect className="w-fit" value={version} onChange={(event) => {
            setVersion(Number(event.target.value)); setSelection('')
          }}>
            {draft.versions.map((v) => <option value={v} key={v}>v{v}</option>)}
          </NativeSelect>
        </label>
        {spec.isPending ? <p role="status">Loading spec…</p> : spec.isError ? <p role="alert">{spec.error.message}</p> :
          <article className="markdown" aria-label="Spec text" tabIndex={0} onMouseUp={select} onKeyUp={select}>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{spec.data}</ReactMarkdown>
          </article>}
      </div>
      {canReview && <div className="stack">
        <InlineComments selection={selection} comments={comments} add={(comment) => {
          setComments([...comments, comment])
          setSelection('')
          window.getSelection()?.removeAllRanges()
        }} remove={(index) => setComments(comments.filter((_, i) => i !== index))} />
        <label className="stack tight">Review note
          <Textarea value={note} maxLength={12_000} onChange={(event) => setNote(event.target.value)} />
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <Button onClick={requestChanges} disabled={pending || spec.isPending || spec.isError || (!comments.length && !note.trim())}>Request changes</Button>
        <Button onClick={approve} variant="primary" disabled={pending || spec.isPending || spec.isError}>Approve &amp; dispatch</Button>
      </div>}
    </div>
  </Modal>
}
