import { NavLink } from 'react-router-dom'
import { Command } from 'lucide-react'
import { Button } from './ui/index.jsx'

export default function HeaderBar({ tabs, onOpenCommands }) {
  return <header className="header">
    <div className="header-inner">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m22 2-7 20-4-9-9-4Z" />
            <path d="M22 2 11 13" />
          </svg>
        </span>
        Dispatch
      </div>
      <nav aria-label="Main navigation">
        {tabs.map(({ id, label, icon: Icon }) => <NavLink key={id} to={`/${id}`}><Icon size={15} />{label}</NavLink>)}
      </nav>
      <Button className="header-cmd" aria-label="Open command palette" onClick={onOpenCommands}><Command size={13} /> K</Button>
    </div>
  </header>
}
