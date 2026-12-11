import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { api } from '../lib/api.js'
import { Badge, Button } from '../components/ui/index.jsx'
import TaskDrawer from '../overview/TaskDrawer.jsx'

const shortTime = (iso) => iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
const shortSha = (sha) => typeof sha === 'string' && sha.length >= 7 ? sha.slice(0, 7) : (sha || '')
const shortRepo = (repo) => typeof repo === 'string' && repo.includes('/') ? repo.split('/').slice(-1)[0] : (repo || '')

function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}

function outcomeTone(status) {
  if (['RECOVERED', 'SELF_FIX_MERGED', 'DEPLOY_PROMOTED', 'PASS'].includes(status)) return 'ok'
  if (['IN_PROGRESS', 'SELF_FIX', 'TOOLING_PR'].includes(status)) return 'accent'
  if (['UNRESOLVED', 'NEEDS_HUMAN', 'TURN_LIMIT', 'NEEDS_WORK', 'sre_timeout', 'sre_turn_limit', 'sre_deploy_rollback', 'sre_deploy_timeout', 'worker_crash'].includes(status)) return 'warn'
  return ''
}

function workflowTone(wf) {
  if (wf.activeSre) return 'accent'
  if (wf.state === 'paused' || wf.state === 'blocked') return 'warn'
  if (wf.state === 'terminal' || wf.state === 'done') return wf.outcome === 'cancelled' ? 'warn' : 'ok'
  return 'accent'
}

function cardRailTone(wf) {
  if (wf.archived) return 'archived'
  if (wf.activeSre) return 'live'
  if (wf.state === 'paused' || wf.state === 'blocked') return 'warn'
  if (wf.state === 'terminal' || wf.state === 'done') return wf.outcome === 'cancelled' ? 'warn' : 'ok'
  return 'active'
}

function workflowLabel(wf) {
  if (wf.state === 'paused' && wf.pauseReason) return `paused · ${wf.pauseReason}`
  if (wf.step) return `${wf.state} · ${wf.step}`
  if (wf.outcome) return `${wf.state} · ${wf.outcome}`
  return wf.state
}

function archivedBreakdown(workflows) {
  const counts = new Map()
  for (const wf of workflows) {
    const label = wf.outcome || wf.state || 'archived'
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts.entries()].map(([label, n]) => `${n} ${label}`).join(' · ')
}

function WorkflowCard({ wf, onSelect }) {
  const prUrl = wf.repo && wf.pr ? `https://github.com/${wf.repo}/pull/${wf.pr}` : null
  return <article className="panel stack sre-card" data-tone={cardRailTone(wf)} data-archived={wf.archived ? '' : undefined} aria-label={wf.task_id}>
    <div className="row spread wrap sre-card-head">
      <div className="row tight wrap">
        <button type="button" className="sre-workflow-link" onClick={() => onSelect(wf.key)}>
          <strong>{wf.task_id}</strong>
          {wf.repo && <span className="sre-repo mono">{shortRepo(wf.repo)}</span>}
        </button>
        <Badge className={`badge--${workflowTone(wf)}`}>{workflowLabel(wf)}</Badge>
        {prUrl && <a className="badge badge--link" href={prUrl} target="_blank" rel="noreferrer">PR #{wf.pr}</a>}
      </div>
      <div className="row tight wrap sre-card-meta">
        <Badge className={wf.strikes >= wf.maxStrikes ? 'badge--warn' : ''}>
          strikes {wf.strikes}/{wf.maxStrikes}
        </Badge>
        <span className="sre-time mono">{shortTime(wf.lastSreAt || wf.updatedAt)}</span>
      </div>
    </div>

    {wf.activeSre && <div className="sre-live stack tight">
      <div className="row spread wrap">
        <div className="row tight wrap">
          <Badge className="badge--accent"><span className="sre-live-dot" aria-hidden="true" /> live · {wf.activeSre.step}</Badge>
          {wf.activeSre.reason && <Badge className="badge--warn">{wf.activeSre.reason}</Badge>}
          {(wf.activeSre.harness || wf.activeSre.model) && <span className="muted mono">
            {[wf.activeSre.harness, wf.activeSre.model].filter(Boolean).join(' · ')}
          </span>}
          {wf.activeSre.deploySha && <Badge className="mono">{shortSha(wf.activeSre.deploySha)}</Badge>}
        </div>
        <span className="sre-time mono">started {shortTime(wf.activeSre.startedAt)}</span>
      </div>
      {wf.activeSre.detail && <p className="sre-detail mono muted">{wf.activeSre.detail}</p>}
    </div>}

    {wf.state === 'paused' && wf.escalationQuestion && <p className="warn-banner">{wf.escalationQuestion}</p>}

    {wf.interventions.length > 0 ? <ol className="sre-interventions">
      {wf.interventions.map((it, idx) => {
        const dur = fmtDuration(it.durationMs)
        const tone = outcomeTone(it.status)
        return <li key={it.sessionId || `${it.step}-${idx}`} className="sre-intervention" data-tone={tone || 'neutral'}>
          <div className="row spread wrap">
            <div className="row tight wrap">
              {it.reason && <Badge>{it.reason}</Badge>}
              {it.step && it.step !== 'sre' && <Badge className="mono">{it.step}</Badge>}
              <Badge className={tone ? `badge--${tone}` : ''}>{it.status || 'unknown'}</Badge>
              {it.pr && wf.repo && <a className="badge badge--link" href={`https://github.com/${wf.repo}/pull/${it.pr}`} target="_blank" rel="noreferrer">
                tooling PR #{it.pr}
              </a>}
              {it.sha && <Badge className="mono">{shortSha(it.sha)}</Badge>}
            </div>
            <span className="sre-time mono nowrap">
              {[dur, shortTime(it.at)].filter(Boolean).join(' · ')}
            </span>
          </div>
          {it.detail && <p className="sre-detail mono muted">{it.detail}</p>}
          {it.summary && <p className="sre-summary">{it.summary}</p>}
        </li>
      })}
    </ol> : wf.issues.length > 0 && <ol className="sre-interventions">
      {wf.issues.map((iss, idx) => <li key={`${iss.reason}-${iss.at || idx}`} className="sre-intervention" data-tone="warn">
        <div className="row spread wrap">
          <div className="row tight wrap">
            <Badge>{iss.reason}</Badge>
            <Badge>no session</Badge>
          </div>
          <span className="sre-time mono nowrap">{shortTime(iss.at)}</span>
        </div>
        {iss.detail && <p className="sre-detail mono muted">{iss.detail}</p>}
      </li>)}
    </ol>}
  </article>
}

export default function SreTab() {
  const [issueFilter, setIssueFilter] = useState(null)
  const [selectedTask, setSelectedTask] = useState(null)
  const [archivedOpen, setArchivedOpen] = useState(false)
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['cwf-sre'],
    queryFn: () => api('/cwf/sre'),
    refetchInterval: 15_000,
  })

  const summary = data?.summary
  const workflows = data?.workflows ?? []
  const filtered = issueFilter
    ? workflows.filter((wf) => wf.activeSre?.reason === issueFilter
      || wf.issues.some((i) => i.reason === issueFilter)
      || wf.interventions.some((i) => i.reason === issueFilter))
    : workflows
  const activeWorkflows = filtered.filter((wf) => !wf.archived)
  const archivedWorkflows = filtered.filter((wf) => wf.archived)

  return <div className="stack sre-tab">
    <section className="panel stack sre-overview" aria-labelledby="sre-overview-heading">
      <div className="row spread wrap sre-header-row">
        <h2 id="sre-overview-heading">SRE activity</h2>
        {summary && <div className="sre-stat-strip">
          {summary.active > 0 && <Badge className="badge--accent"><span className="sre-live-dot" aria-hidden="true" /> {summary.active} running</Badge>}
          {summary.paused > 0 && <Badge className="badge--warn">{summary.paused} paused</Badge>}
          <Badge>{summary.workflows} {summary.workflows === 1 ? 'workflow' : 'workflows'}</Badge>
          <Badge>{summary.wakes} {summary.wakes === 1 ? 'wake' : 'wakes'}</Badge>
          <Badge className={summary.selfFixes24h >= summary.selfFixLimit24h ? 'badge--warn' : ''}>
            self-fixes {summary.selfFixes24h}/{summary.selfFixLimit24h}
          </Badge>
        </div>}
      </div>

      {isPending ? <p role="status" className="muted">Loading SRE activity…</p> :
        isError ? <p role="alert" className="error">{error.message}</p> :
        workflows.length === 0 ? <p className="muted">No Gear 2 SRE activity recorded yet.</p> : (
          (summary.issues.length > 0 || summary.outcomes.length > 0) && <div className="sre-controls">
            {summary.issues.length > 0 && <div className="sre-control-row" role="group" aria-label="Filter by SRE issue">
              <span className="sre-label">Issues</span>
              {summary.issues.map(({ reason, count }) => {
                const active = issueFilter === reason
                return <button key={reason} type="button" className="sre-chip mono"
                  aria-pressed={active} onClick={() => setIssueFilter(active ? null : reason)}>
                  {reason} <span className="sre-chip-count">×{count}</span>
                </button>
              })}
              {issueFilter && <Button className="sre-clear" onClick={() => setIssueFilter(null)}>Clear</Button>}
            </div>}

            {summary.outcomes.length > 0 && <div className="sre-control-row" aria-label="SRE outcomes summary">
              <span className="sre-label">Outcomes</span>
              {summary.outcomes.map(({ status, count }) => (
                <Badge key={status} className={outcomeTone(status) ? `badge--${outcomeTone(status)}` : ''}>
                  {status} ×{count}
                </Badge>
              ))}
            </div>}
          </div>
        )}
    </section>

    {!isPending && !isError && workflows.length > 0 && <section className="stack sre-workflows" aria-label="Workflows with SRE activity">
      {filtered.length === 0 ? <p className="panel muted">No workflows match {issueFilter}.</p> : <>
        {activeWorkflows.length > 0
          ? activeWorkflows.map((wf) => <WorkflowCard key={wf.key} wf={wf} onSelect={setSelectedTask} />)
          : <p className="panel muted">
              {issueFilter
                ? `No active workflows match ${issueFilter}. ${archivedWorkflows.length} archived ${archivedWorkflows.length === 1 ? 'workflow matches' : 'workflows match'} below.`
                : 'No active workflows with SRE activity.'}
            </p>}

        {archivedWorkflows.length > 0 && <div className="stack sre-archived">
          <button type="button" className="sre-archived-toggle" aria-expanded={archivedOpen}
            aria-controls="sre-archived-list" onClick={() => setArchivedOpen((open) => !open)}>
            <span className="row tight">
              {archivedOpen ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
              <span>Archived workflows</span>
              <Badge>{archivedWorkflows.length}</Badge>
            </span>
            <span className="muted mono">{archivedBreakdown(archivedWorkflows)}</span>
          </button>
          {archivedOpen && <div id="sre-archived-list" className="stack sre-archived-list">
            {archivedWorkflows.map((wf) => <WorkflowCard key={wf.key} wf={wf} onSelect={setSelectedTask} />)}
          </div>}
        </div>}
      </>}
    </section>}

    {selectedTask && <TaskDrawer taskKey={selectedTask} close={() => setSelectedTask(null)} />}
  </div>
}
