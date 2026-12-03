import { useState } from 'react'
import { Input } from '../components/ui/index.jsx'

export default function CaptureBox({ create }) {
  const [idea, setIdea] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event) {
    event.preventDefault()
    if (!idea.trim() || pending) return
    setPending(true)
    try { await create(idea); setIdea('') }
    catch { /* The board displays the error and keeps the idea here. */ }
    finally { setPending(false) }
  }

  return <form onSubmit={submit}>
    <Input aria-label="Capture an idea" placeholder="Jot an idea and press Enter" value={idea}
      onChange={(event) => setIdea(event.target.value)} readOnly={pending} maxLength={30_000} />
  </form>
}
