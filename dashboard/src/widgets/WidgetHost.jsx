import { Component, useEffect, useReducer } from 'react'
import { useQuery } from '@tanstack/react-query'
import { runWidgetCommand } from './uebersicht-shim.js'

class WidgetBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <p className="muted">Widget could not render.</p> : this.props.children }
}

function Widget({ widget, name }) {
  const [state, dispatch] = useReducer((current, event) => widget.updateState?.(event, current) ?? current,
    widget.initialState ?? { output: '', error: null })
  const { data } = useQuery({ queryKey: ['widget-command', name], enabled: Boolean(widget.command),
    queryFn: async () => ({ ...(await runWidgetCommand(widget.command)), type: 'UB/COMMAND_RAN' }),
    refetchInterval: widget.refreshFrequency || false, refetchIntervalInBackground: true, structuralSharing: false })
  useEffect(() => { if (data) dispatch(data) }, [data])
  return <div className="widget-body">{widget.render(widget.updateState ? state : (data ?? state), dispatch)}
    {data?.error && <p className="muted" role="status">{data.error}</p>}</div>
}

export default function WidgetHost({ name, title, onSelectTask }) {
  const { data, isError } = useQuery({ queryKey: ['widget-module', name], staleTime: Infinity,
    queryFn: () => import(/* @vite-ignore */ `/api/widgets/${name}.js`) })
  const handleClick = (event) => {
    if (name === 'alerts') {
      queueMicrotask(() => {
        try { localStorage.removeItem('vibeZoom') } catch { /* ignore */ }
        document.documentElement.style.removeProperty('zoom')
      })
    }
    if (!onSelectTask || event.target.closest('button, a')) return
    const row = event.target.closest('[data-task-key]')
    if (row?.dataset.taskKey) onSelectTask(row.dataset.taskKey)
  }
  return <section className="panel widget" aria-label={title} onClick={handleClick}>
    <h2>{title}</h2>
    {isError ? <p className="muted">Widget not configured or unavailable.</p> : data ?
      <WidgetBoundary><Widget widget={data} name={name} /></WidgetBoundary> : <p className="muted">Loading widget…</p>}
  </section>
}
