import { useState } from 'react'
import { Button, Input, Modal, NativeSelect } from '../components/ui/index.jsx'

export default function DispatchDialog({ draft, repos, submit, close }) {
  const [repo, setRepo] = useState(draft.repo ?? '')
  const [startAt, setStartAt] = useState(draft.start_at ?? '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const scheduled = startAt && Date.parse(startAt) > Date.now()

  async function dispatch(event) {
    event.preventDefault()
    setPending(true)
    setError('')
    try { await submit({ repo, start_at: startAt || null }); close() }
    catch (error) { setError(error.message) }
    finally { setPending(false) }
  }

  return <Modal open onOpenChange={(open) => { if (!open) close() }} title={draft.title} description="Dispatch to a repository now or schedule a start.">
    <form className="stack" onSubmit={dispatch}>
      <label className="stack tight">Repository
        <NativeSelect value={repo} onChange={(event) => setRepo(event.target.value)} required>
          <option value="">Select a repo</option>
          {repos.map(({ name }) => <option key={name}>{name}</option>)}
        </NativeSelect>
      </label>
      <label className="stack tight">Start time (optional)
        <Input type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      <Button type="submit" variant="primary" disabled={pending || !repo}>{scheduled ? 'Schedule' : 'Dispatch now'}</Button>
    </form>
  </Modal>
}
