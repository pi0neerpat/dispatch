import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import P5 from 'p5'
import { Button } from '../components/ui/index.jsx'
import { api } from '../lib/api.js'
import OverseerChat, { snapshotKey } from '../overseer/OverseerChat.jsx'
import TaskDetail from '../overseer/TaskDetail.jsx'
import { mountOrb } from '../overseer/orb.js'
import { taskState } from '../overseer/taskState.js'
import '../overseer/overseer.css'

const taskLimit = 24
const priority = (task) => ['alert', 'review'].includes(task.needs?.level) ? 0
  : ['done', 'terminal', 'cancelled', 'merged'].includes(task.state) ? 2 : 1

export default function OverseerTab() {
  const snapshot = useQuery({ queryKey: snapshotKey, queryFn: ({ signal }) => api('/overseer/snapshot', { signal }),
    refetchInterval: 1000, retry: false })
  const [selected, setSelected] = useState(null)
  const [returning, setReturning] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const canvas = useRef(null)
  const close = useRef(null)
  const cards = useRef(new Map())
  const scene = useRef(null)
  const restoreFocus = useRef(null)
  const tasks = snapshot.data?.tasks ?? []
  const task = tasks.find(({ key }) => key === selected)
  const displayed = [...tasks].sort((a, b) => priority(a) - priority(b) ||
    (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0)).slice(0, taskLimit)
  if (task && !displayed.includes(task)) displayed[displayed.length - 1] = task
  const inspecting = new Set(snapshot.data?.inspecting)
  const agentActive = snapshot.data?.agentActive ?? false
  scene.current = { tasks: displayed, inspecting, agentActive, selected: task?.key, returning, cards: cards.current }

  useEffect(() => mountOrb(P5, canvas.current, scene, () => setSelected(null), () => setUnavailable(true)), [])
  useEffect(() => {
    if (task) close.current?.focus({ preventScroll: true })
    else if (restoreFocus.current) {
      cards.current.get(restoreFocus.current)?.focus({ preventScroll: true })
      restoreFocus.current = null
      setSelected(null)
      setReturning(false)
    }
  }, [task?.key])
  useEffect(() => {
    if (!task) return
    const escape = (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        close.current?.focus({ preventScroll: true })
        setReturning(true)
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [task?.key])
  useEffect(() => {
    if (returning && unavailable) setSelected(null)
  }, [returning, unavailable])

  return <div className="overseer">
    <section className="overseer-scene" aria-label="Workflow orb" data-fallback={unavailable || undefined}>
      <div ref={canvas} className="overseer-canvas" />
      {snapshot.isError && <p className="overseer-scene-status" role="alert">cwf unavailable. Retrying…</p>}
      {unavailable && <p className="overseer-scene-status" role="status">WebGL is unavailable</p>}
      {snapshot.isSuccess && !tasks.length && <p className="overseer-scene-status">No cwf workflows found</p>}
      {!task && tasks.length > taskLimit && <p className="overseer-scene-status" role="status">Showing {taskLimit} of {tasks.length} workflows</p>}
      <div className="overseer-labels">
        {displayed.map((item) => {
          const { ink, status, sre, inspected } = taskState(item, inspecting)
          const focused = item.key === selected
          return <button key={item.key} type="button" className="overseer-card" data-ink={ink}
            aria-label={[item.name, status, inspected && 'Overseer inspecting', sre && 'SRE active'].filter(Boolean).join(', ')}
            aria-hidden={task && !focused ? true : undefined} disabled={!!task} data-focused={focused || undefined}
            ref={(node) => {
              if (node) cards.current.set(item.key, node)
              else cards.current.delete(item.key)
            }}
            onClick={() => { restoreFocus.current = item.key; setSelected(item.key) }}><span>{item.name}</span></button>
        })}
      </div>
      {task && <>
        <Button ref={close} className="overseer-close" aria-label="Return to workflow overview"
          onClick={() => setReturning(true)}>×</Button>
        <TaskDetail task={task} inspecting={inspecting} returning={returning} />
      </>}
    </section>
    <OverseerChat busy={agentActive} />
  </div>
}
