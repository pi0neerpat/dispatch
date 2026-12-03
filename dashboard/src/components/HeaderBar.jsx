import { NavLink } from 'react-router-dom'
import { Command } from 'lucide-react'
import { Button } from './ui/index.jsx'

export default function HeaderBar({ tabs, onOpenCommands }) {
  return <header className="header">
    <div className="brand">Dispatch</div>
    <nav aria-label="Main navigation">
      {tabs.map(({ id, label, icon: Icon }) => <NavLink key={id} to={`/${id}`}><Icon size={16} />{label}</NavLink>)}
    </nav>
    <Button aria-label="Open command palette" onClick={onOpenCommands}><Command size={16} /> K</Button>
  </header>
}
