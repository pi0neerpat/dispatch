import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, BookOpenText, Bot, CircleDollarSign, Clock, Cpu, Eye, FileText, Github, Globe2, Sun } from 'lucide-react'
import { Button, Textarea } from '../components/ui/index.jsx'
import { api } from '../lib/api.js'
import { snapshotKey } from './OverseerChat.jsx'
import { detailStatus, phases, taskState } from './taskState.js'
import TaskTimeline, { DurationTrack, SpecMark } from './TaskTimeline.jsx'
import StatusMark from './StatusMark.jsx'
import claudeIcon from './agents/claude.png'
import codexIcon from './agents/codex.png'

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

function History({ title, entries }) {
  return <details className="cockpit-history">
    <summary>{title}{entries?.length ? ` · ${entries.length}` : ''}</summary>
    {!entries?.length ? <p>None recorded</p> : <ol>
      {entries.slice().reverse().map((entry, index) => {
        const timestamp = Date.parse(entry.at)
        const context = entry.summary || entry.detail || entry.reason || entry.pause_reason ||
          [entry.to || entry.status, entry.step || entry.phase].map(readable).filter(Boolean).join(' · ')
        return <li key={index}>
          <div><strong>{readable(entry.type)}</strong>
            {Number.isFinite(timestamp) && <time dateTime={entry.at}>{eventTime.format(timestamp)}</time>}</div>
          {context && <p>{context}</p>}
        </li>
      })}
    </ol>}
  </details>
}

const providerIcons = { claude: claudeIcon, codex: codexIcon }
const models = { terra: Globe2, sol: Sun, opus: BookOpenText, sonnet: FileText }
const phaseMarks = ['Building', 'Verifying', 'Reviewing', 'Complete']

function Signal({ label, icon: Icon, provider, active, tooltip }) {
  return <button className="cockpit-icon cockpit-signal" type="button" data-active={active} aria-label={label} {...tooltip}>
    {provider && <img src={provider} alt="" />}
    <Icon aria-hidden="true" size={21} />
    {active !== undefined && <span aria-hidden="true">{active ? '●' : '○'}</span>}
    <span className="tip" aria-hidden="true">{label}</span>
  </button>
}

function TimeRow({ name, seconds, scale, icon: Icon, tooltip }) {
  const description = name === 'Wall clock'
    ? 'Wall clock · creation to current or terminal state'
    : 'Agent time · sum of recorded phase sessions, including overlaps'
  return <button className="cockpit-time-row" type="button" aria-label={`${name}: ${duration(seconds)}. ${description}`}
    {...tooltip}>
    <Icon aria-hidden="true" size={20} />
    {Number.isFinite(seconds) && scale > 0 && <DurationTrack fraction={seconds / scale} />}
    <span className="cockpit-time-value">{duration(seconds)}</span>
    <span className="tip" aria-hidden="true">{description}</span>
  </button>
}

export default function TaskDetail({ task, inspecting, returning }) {
  const link = task.click?.kind === 'pr' && /^https?:\/\//i.test(task.click.target) ? task.click.target : null
  const [message, setMessage] = useState('')
  const [openTip, setOpenTip] = useState(null)
  const client = useQueryClient()
  const path = `/overseer/tasks/${encodeURIComponent(task.repo_key)}/${encodeURIComponent(task.task_id)}`
  const queryKey = ['overseer-task', task.repo_key, task.task_id]
  const query = useQuery({ queryKey, queryFn: ({ signal }) => api(path, { signal }), refetchInterval: 3_000, retry: false })
  const mutation = useMutation({
    mutationFn: (body) => api(`${path}/actions`, { method: 'POST', body }),
    onSuccess: async () => {
      setMessage('')
      await Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: snapshotKey })])
    },
  })
  const detail = query.data
  const current = { ...task, ...detail?.task }
  const state = taskState(current, inspecting)
  const { phase, ink, sre, inspected } = state
  const actions = detail?.actions ?? []
  const textActions = actions.filter((action) => action !== 'reply')
  const telemetry = detail?.telemetry
  const { tokens, costUsd, costEstimated } = telemetry?.usage ?? {}
  const wallSeconds = telemetry?.wallSeconds
  const agentSeconds = telemetry?.agentSeconds
  const durationScale = Math.max(wallSeconds ?? 0, agentSeconds ?? 0)
  const model = telemetry?.model
  const ModelIcon = models[model?.name?.toLowerCase().split('-').find((part) => Object.hasOwn(models, part))] || Cpu
  const specUrl = telemetry?.specUrl
  const prUrl = telemetry?.prUrl || link
  const needs = task.needs
  const wallLabel = duration(wallSeconds)
  const expandedStatus = detailStatus(current, state)
  const liveStatus = current.outcome === 'merged' ? 'Merged' : expandedStatus
  const tooltip = (name) => ({
    'aria-expanded': openTip === name,
    onClick: () => setOpenTip((open) => open === name ? null : name),
    onKeyDown: (event) => {
      if (event.key !== 'Escape' || openTip !== name) return
      event.stopPropagation()
      setOpenTip(null)
    },
  })
  const requestLabel = detail?.prompt?.question || (needs?.level && needs.level !== 'none'
    ? readable(needs.reason) || (needs.level === 'review' ? 'Review needed' : 'Attention needed')
    : detail?.inboxUnavailable ? 'cwf Inbox is unavailable' : 'No pending request')
  const labels = { feedback: 'Send feedback', nudge: 'Nudge workflow', resume: 'Resume workflow' }
  const responseLabel = textActions.includes('feedback') ? 'Review feedback' : 'Message'
  return <section className="overseer-detail" aria-label="Workflow detail" aria-hidden={returning || undefined}
    inert={returning ? '' : undefined}>
    <div className="overseer-cockpit">
      <header className="cockpit-header">
        <div className="cockpit-title">
          <div><h2>{task.name}</h2><p>{task.repo || task.repo_key}</p></div>
        </div>
        <div className="cockpit-live-status"><StatusMark ink={ink} state={expandedStatus} compact decorative />{liveStatus}</div>
      </header>
      <section className="cockpit-panel cockpit-request" aria-label="Operator requests">
        {detail?.prompt?.options?.length > 0 ? <details>
          <summary>{requestLabel}</summary>
          <p>{detail.prompt.options.join(' · ')}</p>
        </details> : <p>{requestLabel}</p>}
      </section>
      <div className="cockpit-status-row">
        <div className="cockpit-panel cockpit-signals" role="group" aria-label="Model and services">
          <Signal label={model ? `Workflow model · ${model.name}` : 'Workflow model unavailable'}
            icon={ModelIcon} provider={providerIcons[model?.harness]} tooltip={tooltip('model')} />
          <Signal icon={Activity} active={sre} label={sre ? 'SRE active' : 'SRE not active'} tooltip={tooltip('sre')} />
          <Signal icon={Eye} active={inspected} label={inspected ? 'Overseer inspecting' : 'Overseer not inspecting'} tooltip={tooltip('overseer')} />
        </div>
        <div className="cockpit-panel cockpit-links" role="group" aria-label="Workflow links">
          {specUrl && <a className="cockpit-icon" href={specUrl} target="_blank" rel="noreferrer" aria-label="Open spec">
            <SpecMark /><span className="tip" aria-hidden="true">Spec</span>
          </a>}
          {prUrl && <a className="cockpit-icon" href={prUrl} target="_blank" rel="noreferrer" aria-label="Open pull request">
            <Github size={21} aria-hidden="true" /><span className="tip" aria-hidden="true">GitHub pull request</span>
          </a>}
        </div>
      </div>
      <div className="cockpit-panel cockpit-phase-panel">
        {telemetry?.sessions?.length ? <TaskTimeline sessions={telemetry.sessions} wallSeconds={wallSeconds} wallLabel={wallLabel} /> :
          <ol className="overseer-phases" aria-label="Workflow phases">
            {phases.map((name, index) => <li key={name} aria-label={name} aria-current={phase === index ? 'step' : undefined}
              data-ink={phase === index ? ink : undefined}>
              <StatusMark state={phaseMarks[index]} compact decorative />{name}
            </li>)}
          </ol>}
      </div>
      <div className="cockpit-instruments">
        <div className="cockpit-panel cockpit-cost" title={costEstimated ? 'Estimated cost from recorded token usage' : 'Usage reported by task sessions'}>
          <CircleDollarSign size={18} aria-hidden="true" />
          <span>{[Number.isFinite(tokens) && `${tokenCount.format(tokens)} tokens`,
            Number.isFinite(costUsd) && `${usd.format(costUsd)} ${costEstimated ? 'estimated cost' : 'reported cost'}`].filter(Boolean).join(' · ') ||
            (query.isError ? 'Usage unavailable' : detail ? 'No recorded usage' : 'Loading usage…')}</span>
        </div>
        <div className="cockpit-panel cockpit-times">
          <TimeRow name="Wall clock" seconds={wallSeconds} scale={durationScale} icon={Clock} tooltip={tooltip('wall')} />
          <TimeRow name="Agent time" seconds={agentSeconds} scale={durationScale} icon={Bot} tooltip={tooltip('agent')} />
        </div>
      </div>
      {detail && <div className="cockpit-columns">
        <History title="Recent events" entries={detail.events} />
        <History title="SRE history" entries={detail.sreHistory} />
        <History title="Overseer history" entries={detail.overseerHistory} />
      </div>}
      {query.isError && <p role="alert">{query.error.message}</p>}
      {query.isPending && <p role="status">Loading workflow history…</p>}
      <section className="cockpit-response" aria-label="Operator response">
        {needs?.level && needs.level !== 'none' && <section className="cockpit-needs">
          <h3>{needs.level === 'review' ? 'Review needed' : 'Attention needed'}</h3>
          <p>{readable(needs.reason) || 'Check the latest workflow events.'}</p>
        </section>}
        {detail?.prompt && <section className="cockpit-prompt">
          <h3>{detail.prompt.question}</h3>
          {actions.includes('reply') && <div className="cockpit-buttons">
            {detail.prompt.options?.map((choice) => <Button key={choice} size="sm" variant="outline" disabled={mutation.isPending}
              onClick={() => {
                if (!window.confirm(`Submit this decision to cwf?\n\n${choice}`)) return
                mutation.mutate({ action: 'reply', choice, since: detail.prompt.since })
              }}>{choice}</Button>)}
          </div>}
        </section>}
        {textActions.length > 0 && <div className="cockpit-actions">
          <label htmlFor="cockpit-response">{responseLabel}</label>
          <Textarea id="cockpit-response" rows={2} value={message} onChange={(event) => setMessage(event.target.value)}
            maxLength={2000} disabled={mutation.isPending} />
          <div className="cockpit-buttons">
            {textActions.map((action) => <Button key={action} size="sm" variant={action === 'nudge' ? 'outline' : 'default'}
              disabled={mutation.isPending || (action !== 'resume' && !message.trim())}
              onClick={() => mutation.mutate({ action, message })}>{labels[action]}</Button>)}
          </div>
        </div>}
        {detail?.inboxUnavailable && <p role="status">cwf Inbox is unavailable.</p>}
        {mutation.isError && <p role="alert">{mutation.error.message}</p>}
        {mutation.isPending && <p role="status">Sending to cwf…</p>}
        {mutation.isSuccess && <p role="status">Sent to cwf.</p>}
        {detail && !detail.inboxUnavailable && !detail.prompt && !actions.length &&
          (!needs?.level || needs.level === 'none') && <StatusMark state="No pending request" compact />}
      </section>
    </div>
  </section>
}
