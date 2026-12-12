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

export default function TaskDetail({ task, inspecting, returning, closeRef, onClose }) {
  const host = useRef(null)
  const input = useRef(null)
  const focused = useRef(null)
  const sketch = useRef(null)
  const scene = useRef(null)
  const [message, setMessage] = useState('')
  const [openTip, setOpenTip] = useState(null)
  const [openHistory, setOpenHistory] = useState(null)
  const [decision, setDecision] = useState(null)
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
  const usageLabel = [Number.isFinite(tokens) && `${tokenCount.format(tokens)} tokens`,
    Number.isFinite(costUsd) && `${usd.format(costUsd)} ${costEstimated ? 'estimated cost' : 'reported cost'}`].filter(Boolean).join(' · ') ||
    (query.isError ? 'Usage unavailable' : detail ? 'No recorded usage' : 'Loading usage…')
  const metrics = [
    { id: 'wall', label: 'Wall clock', value: duration(telemetry?.wallSeconds), seconds: telemetry?.wallSeconds,
      tip: 'Creation to current or terminal state' },
    { id: 'agent', label: 'Agent time', value: duration(telemetry?.agentSeconds), seconds: telemetry?.agentSeconds,
      tip: 'Sum of recorded phase sessions, including overlaps' },
  ]
  const signals = [
    { id: 'model', label: telemetry?.model?.name || 'Model unavailable',
      tip: telemetry?.model ? `Workflow model · ${telemetry.model.harness || ''} ${telemetry.model.name}` : 'Workflow model unavailable' },
    { id: 'sre', label: 'SRE', tip: state.sre ? 'SRE active' : 'SRE idle', active: state.sre },
    { id: 'overseer', label: 'Overseer', tip: state.inspected ? 'Overseer inspecting' : 'Overseer idle', active: state.inspected },
  ]
  const fallback = task.click?.kind === 'pr' && /^https?:\/\//i.test(task.click.target) ? task.click.target : null
  const links = [
    { id: 'spec', label: 'Spec', accessible: 'Open spec', href: telemetry?.specUrl },
    { id: 'pr', label: 'Pull request', accessible: 'Open pull request', href: telemetry?.prUrl || fallback },
  ].filter(({ href }) => href)
  const textActions = (detail?.actions ?? []).filter((action) => action !== 'reply')
  const choices = detail?.actions?.includes('reply') ? detail.prompt?.options ?? [] : []
  const confirming = decision && decision.since === detail?.prompt?.since && choices.includes(decision.choice)
  const requestActions = confirming ? [
    { id: 'confirm-decision', label: 'Send decision', choice: decision.choice, primary: true },
    { id: 'cancel-decision', label: 'Cancel', choice: decision.choice },
  ] : [
    ...choices.map((choice, index) => ({ id: `reply-${index}`, label: choice, disabled: mutation.isPending, choice })),
    ...textActions.map((action) => ({ id: action, label: labels[action],
      disabled: mutation.isPending || (action !== 'resume' && !message.trim()) })),
  ]
  const needsAttention = ['alert', 'review'].includes(task.needs?.level)
  const needsTitle = task.needs?.level === 'review' ? 'Review needed' : 'Attention needed'
  const responseLabel = textActions.includes('feedback') ? 'Review feedback' : 'Message'
  const request = detail?.prompt || requestActions.length > 0 ? {
    title: confirming ? 'Send this decision to cwf?' : detail?.prompt?.question || (needsAttention ? needsTitle : labels[textActions[0]]),
    text: confirming ? decision.choice : needsAttention ? readable(task.needs.reason) || 'Check the latest workflow events.' : '',
    actions: requestActions,
    inputLabel: !confirming && textActions.length ? responseLabel : '',
  } : null
  const clear = !!detail && !detail.inboxUnavailable && !request
  const inputStatus = mutation.isPending ? 'Sending to cwf…' : mutation.isSuccess ? 'Sent to cwf.' : ''
  const notice = mutation.error?.message || query.error?.message ||
    (detail?.inboxUnavailable ? 'cwf Inbox is unavailable.' : query.isPending ? 'Loading workflow history…' : inputStatus)
  const history = detail ? histories.map(([id, label]) => ({ id, label, rows: historyRows(detail[id] ?? []) })) : []

  function perform(id) {
    if (id === 'close') return onClose()
    const link = links.find((item) => item.id === id)
    if (link) return window.open(link.href, '_blank', 'noopener,noreferrer')
    if (id === 'reply-input') return input.current?.focus()
    if (history.some((item) => item.id === id)) return setOpenHistory((open) => open === id ? null : id)
    if ([...signals, ...metrics].some((item) => item.id === id)) return setOpenTip((open) => open === id ? null : id)
    const action = requestActions.find((item) => item.id === id)
    if (!action || action.disabled) return
    if (confirming) {
      setDecision(null)
      if (id === 'confirm-decision') mutation.mutate({ action: 'reply', ...decision })
    } else if (action.choice !== undefined) {
      setDecision({ choice: action.choice, since: detail.prompt.since })
    } else mutation.mutate({ action: id, message })
  }

  scene.current = { title: task.name, repo: task.repo || task.repo_key, status, expandedStatus, ...state,
    signals, links, metrics, usageLabel, series, timeline: telemetry?.sessions ?? [], wallSeconds: telemetry?.wallSeconds,
    history, openHistory, openTip, request, clear, notice, perform, focused,
    positionInput: (rect) => {
      if (input.current && rect) {
        const { x, y, w, h } = rect
        Object.assign(input.current.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` })
      }
    },
  }
  useLayoutEffect(() => {
    sketch.current = mountTaskDetail(host.current, () => scene.current)
    return () => { sketch.current.remove(); sketch.current = null }
  }, [])
  useLayoutEffect(() => { sketch.current?.redraw() })
  useLayoutEffect(() => {
    if (confirming) host.current.parentElement.querySelector('[data-decision-cancel]')?.focus({ preventScroll: true })
    else if (decision == null && focused.current?.includes('-decision')) closeRef.current?.focus({ preventScroll: true })
  }, [confirming, decision, closeRef])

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
      if (confirming || openTip) {
        event.preventDefault()
        if (confirming) setDecision(null)
        else setOpenTip(null)
      }
    }}>
    <div className="overseer-detail-stage">
      <div ref={host} data-testid="task-detail-canvas" aria-hidden="true" />
      <div className="overseer-detail-mirror">
        <button ref={closeRef} type="button" onClick={onClose} {...focus('close')}>Return to workflow overview</button>
        <h2>{task.name}</h2>
        <p>{task.repo || task.repo_key}</p>
        <p data-testid="task-status" aria-live="polite">{status}</p>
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
        {!!series.length && <ol aria-label="Cumulative cost over time">
          {series.map((point) => <li key={point.timestamp}>
            <time dateTime={point.timestamp}>{eventTime.format(Date.parse(point.timestamp))}</time>
            {' · '}{usd.format(point.costUsd)} · {tokenCount.format(point.tokens)} tokens
          </li>)}
        </ol>}
        {metrics.map(({ id, label, value, tip }) => tooltip(id, `${label}: ${value}. ${tip}`))}
        {history.map(({ id, label, rows }) => <section key={id} aria-label={label}>
          <button type="button" aria-expanded={openHistory === id} onClick={() => perform(id)} {...focus(id)}>
            {label}{rows.length ? ` · ${rows.length}` : ''}
          </button>
          {openHistory === id && (rows.length ? <ol>{rows.map(({ label, date, text }, index) =>
            <li key={index}>{[label, date, text].filter(Boolean).join(' · ')}</li>)}</ol> : <p>None recorded</p>)}
        </section>)}
      </div>
      <section aria-label="Operator response">
        <div className="overseer-detail-mirror">
          {request && <><h3 aria-live="polite">{request.title}</h3>{request.text && <p>{request.text}</p>}</>}
          {clear && <span role="img" aria-label="No pending request" />}
          {requestActions.filter(({ choice }) => choice !== undefined).map(({ id, label, disabled }) =>
            <button key={id} type="button" disabled={disabled} data-decision-cancel={id === 'cancel-decision' || undefined}
              onClick={() => perform(id)} {...focus(id)}>{label}</button>)}
        </div>
        {request?.inputLabel && <textarea ref={input} className="overseer-detail-input" aria-label={responseLabel}
          value={message} onChange={(event) => setMessage(event.target.value)} maxLength={2000} disabled={mutation.isPending}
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
