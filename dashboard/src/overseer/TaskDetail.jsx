import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Textarea } from '../components/ui/index.jsx'
import { api } from '../lib/api.js'
import { snapshotKey } from './OverseerChat.jsx'
import { phases, taskState } from './taskState.js'

const readable = (value) => typeof value === 'string' ? value.replaceAll('_', ' ') : ''
const duration = (seconds) => {
  if (!Number.isFinite(seconds)) return 'Unknown'
  if (seconds < 60) return `${Math.floor(seconds)}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`
}
const eventTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function History({ title, entries }) {
  return <section className="cockpit-history">
    <h3>{title}</h3>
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
  </section>
}

export default function TaskDetail({ task, inspecting, returning }) {
  const { phase, glyph, status, ink, sre, inspected } = taskState(task, inspecting)
  const link = task.click?.kind === 'pr' && /^https?:\/\//i.test(task.click.target) ? task.click.target : null
  const [message, setMessage] = useState('')
  const client = useQueryClient()
  const path = `/overseer/tasks/${encodeURIComponent(task.repo_key)}/${encodeURIComponent(task.task_id)}`
  const queryKey = ['overseer-task', task.repo_key, task.task_id]
  const query = useQuery({ queryKey, queryFn: ({ signal }) => api(path, { signal }), refetchInterval: 15_000, retry: false })
  const mutation = useMutation({
    mutationFn: (body) => api(`${path}/actions`, { method: 'POST', body }),
    onSuccess: async () => {
      setMessage('')
      await Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: snapshotKey })])
    },
  })
  const detail = query.data
  const actions = detail?.actions ?? []
  const textActions = actions.filter((action) => action !== 'reply')
  const needs = task.needs
  const step = readable(task.step)
  const labels = { feedback: 'Send feedback', nudge: 'Nudge workflow', resume: 'Resume workflow' }
  const responseLabel = textActions.includes('feedback') ? 'Review feedback' : 'Message'
  return <section className="overseer-detail" aria-label="Workflow detail" aria-hidden={returning || undefined}
    inert={returning ? '' : undefined}>
    <div className="overseer-cockpit">
      <header className="cockpit-header">
        <div className="cockpit-title"><span className="overseer-status-mark" data-ink={ink} aria-hidden="true">{glyph}</span>
          <div><h2>{task.name}</h2><p>{task.repo || task.repo_key}</p></div>
        </div>
        {link && <a className="button button--outline" href={link} target="_blank" rel="noreferrer"
          aria-label="Open pull request">Open PR{task.pr ? ` #${task.pr}` : ''}</a>}
      </header>
      <dl className="cockpit-state">
        <div><dt>State</dt><dd>{status} <span>({readable(task.state) || 'unknown'})</span></dd></div>
        <div><dt>Current step</dt><dd>{step || phases[phase]}{sre && ' · SRE active'}{inspected && ' · Overseer inspecting'}</dd></div>
        <div><dt>Elapsed</dt><dd>{duration(task.elapsed_seconds)}</dd></div>
      </dl>
      <ol className="overseer-phases" aria-label="Workflow phases">
        {phases.map((name, index) => <li key={name} aria-label={name} aria-current={phase === index ? 'step' : undefined}
          data-ink={phase === index ? ink : undefined}>{name}</li>)}
      </ol>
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
      {query.isError && <p role="alert">{query.error.message}</p>}
      {query.isPending && <p role="status">Loading workflow history…</p>}
      {detail && <div className="cockpit-columns">
        <History title="Recent events" entries={detail.events} />
        <History title="SRE history" entries={detail.sreHistory} />
        <History title="Overseer history" entries={detail.overseerHistory} />
      </div>}
    </div>
  </section>
}
