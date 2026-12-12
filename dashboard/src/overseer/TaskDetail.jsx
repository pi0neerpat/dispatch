import { useLayoutEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api.js'
import { snapshotKey } from './OverseerChat.jsx'
import { detailStatus, phases, taskState } from './taskState.js'
import { mountTaskDetail } from './taskDetailCanvas.js'

const readable = (value) => typeof value === 'string' ? value.replaceAll('_', ' ') : ''
const duration = (seconds) => {
  if (!Number.isFinite(seconds)) return 'Unknown'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const remaining = String(Math.floor(seconds) % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remaining}` : `${minutes}:${remaining}`
}
const eventTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const tokenCount = new Intl.NumberFormat()
const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' })

const labels = { feedback: 'Send feedback', nudge: 'Nudge workflow', resume: 'Resume workflow' }
const histories = [
  ['events', 'Recent events'], ['sreHistory', 'SRE history'], ['overseerHistory', 'Overseer history'],
]

function historyRows(entries) {
  return entries.slice().reverse().map((entry) => ({
    label: readable(entry.type),
    date: Number.isFinite(Date.parse(entry.at)) ? eventTime.format(Date.parse(entry.at)) : '',
    text: entry.summary || entry.detail || entry.reason || entry.pause_reason ||
      [entry.to || entry.status, entry.step || entry.phase].map(readable).filter(Boolean).join(' · '),
  }))
}

function costByPhase(series, sessions) {
  if (!series.length) return []
  const last = series.at(-1)
  const lastAt = Date.parse(last.timestamp)
  const completed = sessions.map(({ phase, endAt, active, startAt }) => ({
    phase, at: active ? lastAt : Date.parse(endAt ?? startAt),
  })).filter(({ at }) => Number.isFinite(at)).sort((a, b) => a.at - b.at)
  const checkpoints = []
  let index = -1
  for (const { phase, at } of completed) {
    while (index + 1 < series.length && Date.parse(series[index + 1].timestamp) <= at) index++
    if (index >= 0) checkpoints.push({ ...series[index], phase })
    else checkpoints.push({ timestamp: new Date(at).toISOString(), costUsd: 0, tokens: 0, phase })
  }
  if (index < series.length - 1) checkpoints.push({ ...last, phase: sessions.at(-1)?.phase })
  return checkpoints
}

export default function TaskDetail({ task, inspecting, returning, closeRef, onClose }) {
  const host = useRef(null)
  const input = useRef(null)
  const focused = useRef(null)
  const sketch = useRef(null)
  const scene = useRef(null)
  const [message, setMessage] = useState('')
  const [openTip, setOpenTip] = useState(null)
  const [openHistory, setOpenHistory] = useState({})
  const [summaryOpen, setSummaryOpen] = useState(false)
  const path = `/overseer/tasks/${encodeURIComponent(task.repo_key)}/${encodeURIComponent(task.task_id)}`
  const queryKey = ['overseer-task', task.repo_key, task.task_id]
  const client = useQueryClient()
  const query = useQuery({ queryKey, queryFn: ({ signal }) => api(path, { signal }), refetchInterval: 3_000, retry: false })
  const mutation = useMutation({
    mutationFn: (body) => api(`${path}/actions`, { method: 'POST', body }),
    onSuccess: () => {
      setMessage('')
      void client.invalidateQueries({ queryKey: snapshotKey })
      return client.invalidateQueries({ queryKey })
    },
  })
  const detail = query.data
  const current = { ...task, ...detail?.task }
  const state = taskState(current, inspecting)
  const expandedStatus = detailStatus(current, state)
  const status = current.outcome === 'merged' ? 'Merged' : expandedStatus
  const telemetry = detail?.telemetry
  const { tokens, costUsd, costEstimated, series = [] } = telemetry?.usage ?? {}
  const timeline = telemetry?.sessions ?? []
  const costCheckpoints = costByPhase(series, timeline)
  const meanCost = costCheckpoints.reduce((sum, point) => sum + point.costUsd, 0) / costCheckpoints.length
  const usageLabel = [Number.isFinite(tokens) && `${tokenCount.format(tokens)} tokens`,
    Number.isFinite(costUsd) && `${usd.format(costUsd)} ${costEstimated ? 'estimated cost' : 'reported cost'}`].filter(Boolean).join(' · ') ||
    (query.isError ? 'Usage unavailable' : detail ? 'No recorded usage' : 'Loading usage…')
  const metrics = [
    { id: 'wall', label: 'Wall clock', value: duration(telemetry?.wallSeconds), seconds: telemetry?.wallSeconds,
      tip: 'Wall clock · creation to current or terminal state' },
    { id: 'agent', label: 'Agent time', value: duration(telemetry?.agentSeconds), seconds: telemetry?.agentSeconds,
      tip: 'Agent time · sum of recorded phase sessions, including overlaps' },
  ]
  const model = telemetry?.model
  const modelIcon = model?.name?.toLowerCase().split('-').find((part) => ['terra', 'sol', 'opus', 'sonnet'].includes(part)) || 'cpu'
  const signals = [
    { id: 'model', icon: modelIcon, provider: model?.harness,
      tip: model ? `Workflow model · ${model.name}` : 'Workflow model unavailable' },
    { id: 'sre', label: state.sre ? 'SRE active' : 'SRE not active', icon: 'activity', tip: state.sre ? 'SRE active' : 'SRE not active', active: state.sre },
    { id: 'overseer', label: state.inspected ? 'Overseer inspecting' : 'Overseer not inspecting', icon: 'eye',
      tip: state.inspected ? 'Overseer inspecting' : 'Overseer not inspecting', active: state.inspected },
  ]
  const fallback = task.click?.kind === 'pr' && /^https?:\/\//i.test(task.click.target) ? task.click.target : null
  const links = [
    { id: 'spec', icon: 'spec', accessible: 'Open spec', tip: 'Spec', href: telemetry?.specUrl },
    { id: 'pr', icon: 'github', accessible: 'Open pull request', tip: 'GitHub pull request', href: telemetry?.prUrl || fallback },
  ].filter(({ href }) => href)
  const textActions = (detail?.actions ?? []).filter((action) => action !== 'reply')
  const choices = detail?.actions?.includes('reply') ? detail.prompt?.options ?? [] : []
  const requestActions = [
    ...choices.map((choice, index) => ({ id: `reply-${index}`, label: choice, disabled: mutation.isPending, choice })),
    ...textActions.map((action) => ({ id: action, label: labels[action],
      disabled: mutation.isPending || (action !== 'resume' && !message.trim()) })),
  ]
  const needsAttention = ['alert', 'review'].includes(task.needs?.level)
  const needsTitle = task.needs?.level === 'review' ? 'Review needed' : 'Attention needed'
  const responseLabel = textActions.includes('feedback') ? 'Review feedback' : 'Message'
  const request = detail?.prompt || requestActions.length > 0 || needsAttention ? {
    question: detail?.prompt?.question,
    needsTitle: needsAttention ? needsTitle : '',
    reason: needsAttention ? readable(task.needs.reason) || 'Check the latest workflow events.' : '',
    actions: requestActions,
    inputLabel: textActions.length ? responseLabel : '',
  } : null
  const clear = !!detail && !detail.inboxUnavailable && !request
  const inputStatus = mutation.isPending ? 'Sending to cwf…' : mutation.isSuccess ? 'Sent to cwf.' : ''
  const notice = mutation.error?.message || query.error?.message ||
    (detail?.inboxUnavailable ? 'cwf Inbox is unavailable.' : query.isPending ? 'Loading workflow history…' : inputStatus)
  const history = detail ? histories.map(([id, label]) => ({
    id, label, open: !!openHistory[id], rows: historyRows(detail[id] ?? []),
  })) : []
  const summary = {
    label: detail?.prompt?.question || (needsAttention ? readable(task.needs.reason) || needsTitle :
      detail?.inboxUnavailable ? 'cwf Inbox is unavailable' : 'No pending request'),
    options: detail?.prompt?.options ?? [],
    open: summaryOpen,
  }

  function perform(id) {
    if (id === 'close') return onClose()
    const link = links.find((item) => item.id === id)
    if (link) return window.open(link.href, '_blank', 'noopener,noreferrer')
    if (id === 'reply-input') return input.current?.focus()
    if (id === 'request-summary') return setSummaryOpen((open) => !open)
    if (history.some((item) => item.id === id)) return setOpenHistory((open) => ({ ...open, [id]: !open[id] }))
    if ([...signals, ...metrics].some((item) => item.id === id)) return setOpenTip((open) => open === id ? null : id)
    const action = requestActions.find((item) => item.id === id)
    if (!action || action.disabled) return
    if (action.choice !== undefined) {
      if (window.confirm(`Submit this decision to cwf?\n\n${action.choice}`)) mutation.mutate({ action: 'reply', choice: action.choice, since: detail.prompt.since })
    } else mutation.mutate({ action: id, message })
  }

  scene.current = { title: task.name, repo: task.repo || task.repo_key, ...state, status, expandedStatus,
    signals, links, metrics, usageLabel, costCheckpoints, timeline, wallSeconds: telemetry?.wallSeconds,
    history, summary, openTip, request, clear, notice, perform, focused, wallLabel: metrics[0].value,
    inputHeight: () => input.current?.offsetHeight || 58,
    positionInput: (rect) => {
      if (input.current && rect) {
        const { x, y, w } = rect
        Object.assign(input.current.style, { left: `${x}px`, top: `${y}px`, width: `${w}px` })
      }
    },
  }
  useLayoutEffect(() => {
    sketch.current = mountTaskDetail(host.current, () => scene.current)
    return () => { sketch.current.remove(); sketch.current = null }
  }, [])
  useLayoutEffect(() => { sketch.current?.redraw() })
  const hasInput = !!request?.inputLabel
  useLayoutEffect(() => {
    if (!hasInput) return
    const observer = new ResizeObserver(() => sketch.current?.redraw())
    observer.observe(input.current)
    return () => observer.disconnect()
  }, [hasInput])
  const focus = (id) => ({
    onFocus: () => {
      focused.current = id
      sketch.current?.focus(id)
    },
    onBlur: () => {
      focused.current = null
      sketch.current?.redraw()
    },
  })
  const tooltip = (id, label) => <button key={id} type="button" aria-expanded={openTip === id}
    onClick={() => perform(id)} {...focus(id)}>{label}</button>

  return <section className="overseer-detail" aria-label="Workflow detail" aria-hidden={returning || undefined} inert={returning || undefined}
    onKeyDown={(event) => {
      if (event.key !== 'Escape') return
      if (openTip) {
        event.preventDefault()
        setOpenTip(null)
      }
    }}>
    <div className="overseer-detail-stage">
      <div ref={host} data-testid="task-detail-canvas" aria-hidden="true" />
      <div className="overseer-detail-mirror">
        <button ref={closeRef} type="button" onClick={onClose} {...focus('close')}>Return to workflow overview</button>
        <h2>{task.name}</h2>
        <p>{task.repo || task.repo_key}</p>
        <p data-testid="task-status" aria-live="polite">{status}</p>
        <section aria-label="Operator requests">
          {summary.options.length ? <>
            <button type="button" aria-expanded={summary.open} onClick={() => perform('request-summary')}
              {...focus('request-summary')}>{summary.label}</button>
            {summary.open && <p>{summary.options.join(' · ')}</p>}
          </> : <p>{summary.label}</p>}
        </section>
        <div role="group" aria-label="Model and services">
          {signals.map(({ id, tip }) => tooltip(id, tip))}
        </div>
        <div role="group" aria-label="Workflow links">
          {links.map(({ id, accessible, href }) =>
            <a key={id} href={href} target="_blank" rel="noreferrer" {...focus(id)}>{accessible}</a>)}
        </div>
        <ol aria-label="Workflow phases">
          {phases.map((name, index) => <li key={name} aria-current={state.phase === index ? 'step' : undefined}>{name}</li>)}
        </ol>
        {telemetry?.sessions?.length > 0 && <ol aria-label="Actual phase sessions in order">
          {telemetry.sessions.map((session, index) =>
            <li key={index}>{readable(session.phase)} · {session.active ? 'Active' : duration(session.seconds)}</li>)}
        </ol>}
        <p data-testid="task-usage">{usageLabel}</p>
        {!!costCheckpoints.length && <>
          <p>Mean cumulative cost {usd.format(meanCost)} across {costCheckpoints.length} phase checkpoints.</p>
          <ol aria-label="Cumulative cost over time">
            {costCheckpoints.map((point, index) => <li key={index}>
              {point.phase && `${readable(point.phase)} · `}
              <time dateTime={point.timestamp}>{eventTime.format(Date.parse(point.timestamp))}</time>
              {' · '}{usd.format(point.costUsd)} · {tokenCount.format(point.tokens)} tokens
            </li>)}
          </ol>
        </>}
        {metrics.map(({ id, label, value, tip }) => tooltip(id, `${label}: ${value}. ${tip}`))}
        {history.map(({ id, label, rows, open }) => <section key={id} aria-label={label}>
          <button type="button" aria-expanded={open} onClick={() => perform(id)} {...focus(id)}
            onKeyDown={(event) => { if (open && sketch.current?.scroll(id, event.key)) event.preventDefault() }}>
            {label}{rows.length ? ` · ${rows.length}` : ''}
          </button>
          {open && (rows.length ? <ol>{rows.map(({ label, date, text }, index) =>
            <li key={index}>{[label, date, text].filter(Boolean).join(' · ')}</li>)}</ol> : <p>None recorded</p>)}
        </section>)}
      </div>
      <section aria-label="Operator response">
        <div className="overseer-detail-mirror">
          {request?.needsTitle && <><h3>{request.needsTitle}</h3><p>{request.reason}</p></>}
          {request?.question && <h3 aria-live="polite">{request.question}</h3>}
          {clear && <span role="img" aria-label="No pending request" />}
          {requestActions.filter(({ choice }) => choice !== undefined).map(({ id, label, disabled }) =>
            <button key={id} type="button" disabled={disabled}
              onClick={() => perform(id)} {...focus(id)}>{label}</button>)}
        </div>
        {request?.inputLabel && <textarea ref={input} className="overseer-detail-input" aria-label={responseLabel}
          rows={2} value={message} onChange={(event) => setMessage(event.target.value)} maxLength={2000} disabled={mutation.isPending}
          {...focus('reply-input')} />}
        <div className="overseer-detail-mirror">
          {requestActions.filter(({ choice }) => choice === undefined).map(({ id, label, disabled }) =>
            <button key={id} type="button" disabled={disabled} onClick={() => perform(id)} {...focus(id)}>{label}</button>)}
          <p role={mutation.isError || query.isError ? 'alert' : 'status'}>{notice}</p>
        </div>
      </section>
    </div>
  </section>
}
