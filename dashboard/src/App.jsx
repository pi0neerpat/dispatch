import { Suspense, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import CommandPalette from './components/CommandPalette.jsx'
import HeaderBar from './components/HeaderBar.jsx'
import LoadingView from './components/LoadingView.jsx'
import { TABS } from './tabs.js'

export default function App() {
  const [commands, setCommands] = useState(false)
  const { pathname } = useLocation()
  const studio = /^\/staging(\/|$)/.test(pathname)
  const fullBleed = /^\/(overseer|organism)(\/|$)/.test(pathname)
  useEffect(() => {
    // alerts.widget persists Übersicht zoom to localStorage/html.style.zoom; keep Dispatch unzoomed.
    try { localStorage.removeItem('vibeZoom') } catch { /* ignore storage errors */ }
    document.documentElement.style.removeProperty('zoom')
    const shortcut = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommands((open) => !open)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  return <>
    <HeaderBar tabs={TABS} onOpenCommands={() => setCommands(true)} />
    <main className={fullBleed ? 'main--full-bleed' : studio ? 'main--studio' : undefined}>
      <Suspense fallback={<LoadingView />}>
        <Routes>
          {TABS.map(({ id, component: Page }) => <Route key={id} path={`/${id}`} element={<Page />} />)}
          {TABS.filter(({ id }) => id === 'staging').map(({ id, component: Page }) => <Route key={`${id}-slug`} path={`/${id}/:slug`} element={<Page />} />)}
          <Route path="*" element={<Navigate to={`/${TABS[0].id}`} replace />} />
        </Routes>
      </Suspense>
    </main>
    {commands && <CommandPalette tabs={TABS} onClose={() => setCommands(false)} />}
  </>
}
