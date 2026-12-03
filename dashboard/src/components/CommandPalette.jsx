import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Input, Modal } from './ui/index.jsx'

export default function CommandPalette({ tabs, onClose }) {
  const [query, setQuery] = useState('')
  return <Modal open onOpenChange={(open) => { if (!open) onClose() }} title="Command palette" description="Jump to a Dispatch tab.">
    <div className="stack">
      <Input aria-label="Filter tabs" value={query} onChange={(event) => setQuery(event.target.value)} />
      {tabs.filter(({ label }) => label.toLowerCase().includes(query.toLowerCase())).map(({ id, label }) =>
        <Link className="button button--outline" key={id} to={`/${id}`} onClick={onClose}>{label}</Link>)}
    </div>
  </Modal>
}
