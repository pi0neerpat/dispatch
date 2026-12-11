import { useQuery } from '@tanstack/react-query'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api } from '../lib/api.js'
import { Badge, Modal } from '../components/ui/index.jsx'

const shortTime = (iso) => iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'
const shortSha = (sha) => typeof sha === 'string' && sha.length >= 7 ? sha.slice(0, 7) : (sha || '—')
const fmtDuration = (ms) => {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}

function buildTimeline(events = []) {
  const sessions = new Map()
  const rows = []
  for (const event of events) {
    const type = event.type
    if (type === 'session_start' && event.session_id) {
      sessions.set(event.session_id, event)
      rows.push({
        at: event.at,
        kind: event.phase || 'session',
        badge: 'session',
        detail: [event.harness, event.model, event.codex_home?.replace(/^.*\/(?=\.)/, '~/')].filter(Boolean).join(' · '),
      })
    } else if (type === 'session_end') {
      const start = event.session_id ? sessions.get(event.session_id) : null
      const dur = start?.at && event.at ? fmtDuration(Date.parse(event.at) - Date.parse(start.at)) : ''
      rows.push({ at: event.at, kind: `${event.phase || 'session'} ended`, badge: 'muted', detail: dur ? `duration ${dur}` : '' })
    } else if (type === 'v2_state') {
      const label = event.to === 'active' && event.step ? `active · ${event.step}` : event.outcome ? `${event.to} · ${event.outcome}` : event.to
      rows.push({ at: event.at, kind: label, badge: event.to === 'paused' ? 'warn' : event.to === 'terminal' ? 'ok' : 'accent', detail: event.pause_reason || '' })
    } else if (type === 'transition') {
      rows.push({ at: event.at, kind: `${event.from || ''} → ${event.to}`, badge: event.to === 'blocked' ? 'warn' : 'accent', detail: event.reason || '' })
    } else if (['outer_gate_passed', 'package_posted', 'kw_status', 'pr_merged', 'v2_anomaly', 'sre_outcome', 'sre_self_fix_merged', 'sre_deploy_promoted', 'v2_reclaim', 'circuit_breaker'].includes(type)) {
      const detail = event.reason || event.status || (event.pr ? `PR #${event.pr}` : '') || event.result?.action || ''
      rows.push({ at: event.at, kind: type, badge: type.startsWith('sre') || type === 'v2_anomaly' || type === 'circuit_breaker' ? 'warn' : 'ok', detail })
    }
  }
  return rows
}

function verdictTone(status) {
  if (['PASS', 'READY', 'ready', 'RECOVERED', 'approve', 'approved'].includes(status)) return 'ok'
  if (['NEEDS_WORK', 'NEEDS_HUMAN', 'stuck', 'TURN_LIMIT', 'UNRESOLVED'].includes(status)) return 'warn'
  return ''
}

export default function TaskDrawer({ taskKey, close }) {
  const slash = taskKey ? taskKey.indexOf('/') : -1
  const repoKey = slash > 0 ? taskKey.slice(0, slash) : ''
  const taskId = slash > 0 ? taskKey.slice(slash + 1) : ''
  const query = useQuery({
    queryKey: ['cwf-task', taskKey],
    enabled: Boolean(repoKey && taskId),
    queryFn: () => api(`/cwf/tasks/${encodeURIComponent(repoKey)}/${encodeURIComponent(taskId)}`),
    refetchInterval: 15_000,
  })
  const data = query.data
  const task = data?.task
  const timeline = buildTimeline(data?.events)
  const fallbackVerdicts = task ? [
    task.last_builder && { step: 'build', ...task.last_builder },
    task.last_verdict && { step: 'verify', ...task.last_verdict },
    task.last_design_audit && { step: 'design_audit', ...task.last_design_audit },
    task.last_review && { step: 'review', ...task.last_review },
  ].filter(Boolean) : []
  const verdicts = data?.results?.length ? data.results : fallbackVerdicts
  const hasSre = Boolean(task?.sre_attempts?.length || task?.sre_anomaly || task?.sre_deploy || data?.sreArtifacts?.length)
  const prUrl = task?.repo && task?.pr ? `https://github.com/${task.repo}/pull/${task.pr}` : null

  return <Modal open={Boolean(taskKey)} drawer onOpenChange={(open) => { if (!open) close() }}
    title={taskId || 'Task inspector'}
    description={task ? `${task.repo || repoKey} · ${task.branch || 'no branch'} · read-only execution trace` : 'Read-only CWF task inspector'}>
    {query.isPending ? <p role="status" className="muted">Loading task trace…</p> :
      query.isError ? <p role="alert" className="error">{query.error.message}</p> :
      <div className="stack">
        <section className="panel stack tight" aria-label="Task summary">
          <div className="row wrap">
            <Badge className="badge--accent">{task.engine || 'v1'}</Badge>
            <Badge className={task.state === 'paused' || task.state === 'blocked' ? 'badge--warn' : task.state === 'terminal' || task.state === 'done' ? 'badge--ok' : ''}>
              {task.state}{task.step ? ` · ${task.step}` : task.outcome ? ` · ${task.outcome}` : ''}
            </Badge>
            {prUrl && <a className="badge badge--link" href={prUrl} target="_blank" rel="noreferrer">PR #{task.pr}</a>}
            {task.review?.kw?.status && <Badge className={`badge--${verdictTone(task.review.kw.status)}`}>review: {task.review.kw.status}</Badge>}
            <Badge>head {shortSha(task.head_sha)}</Badge>
            {task.merged_commit && <Badge>merged {shortSha(task.merged_commit)}</Badge>}
          </div>
          <div className="meta-grid">
            <div><span className="muted">Bounces</span><strong>{task.bounces_since_human ?? 0}</strong></div>
            <div><span className="muted">SRE strikes</span><strong>{task.sre_strikes ?? 0} / 3</strong></div>
            <div><span className="muted">Session</span><strong>{[task.session?.harness, task.session?.model].filter(Boolean).join(' · ') || '—'}</strong></div>
            <div><span className="muted">Created</span><strong>{shortTime(task.timestamps?.created)}</strong></div>
          </div>
          {task.pause_reason && <p className="warn-banner">Paused: {task.pause_reason}</p>}
          {task.escalation?.question && <p className="warn-banner">Escalation: {task.escalation.question}</p>}
        </section>

        <section className="panel stack tight" aria-label="Execution timeline">
          <h3>Execution timeline ({timeline.length})</h3>
          {timeline.length === 0 ? <p className="muted">No recorded transitions.</p> :
            <div className="scroll-table">
              <table className="sys-table">
                <thead><tr><th>Time</th><th>Step / Event</th><th>Details</th></tr></thead>
                <tbody>
                  {timeline.map((row, idx) => <tr key={idx}>
                    <td className="mono nowrap muted">{shortTime(row.at)}</td>
                    <td><Badge className={row.badge ? `badge--${row.badge}` : ''}>{row.kind}</Badge></td>
                    <td className="mono">{row.detail || '—'}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>}
        </section>

        <section className="panel stack tight" aria-label="Worker verdicts">
          <h3>Worker &amp; review verdicts ({verdicts.length})</h3>
          {verdicts.length === 0 ? <p className="muted">No structured verdicts recorded.</p> :
            <div className="stack tight">
              {verdicts.map((v, idx) => <div key={v.file || idx} className="verdict-card stack tight">
                <div className="row spread wrap">
                  <div className="row tight">
                    <strong className="mono">{v.step || 'step'}</strong>
                    <Badge className={`badge--${verdictTone(v.status)}`}>{v.status || 'unknown'}</Badge>
                    {v.worktree_clean === true && <Badge className="badge--ok">clean worktree</Badge>}
                    {v.worktree_clean === false && <Badge className="badge--warn">dirty worktree</Badge>}
                  </div>
                  <span className="muted mono">{shortTime(v.at)}</span>
                </div>
                {v.summary && <p>{v.summary}</p>}
                {Array.isArray(v.defects) && v.defects.length > 0 && <ul className="defect-list">
                  {v.defects.map((d, i) => <li key={i}>{typeof d === 'string' ? d : JSON.stringify(d)}</li>)}
                </ul>}
              </div>)}
            </div>}
        </section>

        {data.reviewPackage && <section className="panel stack tight" aria-label="Review package">
          <details open>
            <summary><strong>Review package</strong> <span className="muted mono">{data.reviewPackage.name}</span></summary>
            <article className="markdown" style={{ marginTop: 'var(--space-3)' }}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{data.reviewPackage.content}</ReactMarkdown>
            </article>
          </details>
        </section>}

        <section className="panel stack tight" aria-label="Gear 2 SRE">
          <h3>Gear 2 Frontier SRE</h3>
          {!hasSre ? <p className="muted">No Gear 2 SRE wakes or self-surgery attempts for this task.</p> :
            <div className="stack tight">
              {task.sre_anomaly && <p className="warn-banner">Anomaly: {task.sre_anomaly.reason} — {task.sre_anomaly.detail}</p>}
              {task.sre_deploy && <p className="mono">Deploy: {JSON.stringify(task.sre_deploy)}</p>}
              {(task.sre_attempts || []).map((a, idx) => <div key={idx} className="verdict-card mono">
                {a.outcome || a.status || 'attempt'} · {a.reason || a.summary || JSON.stringify(a)}
              </div>)}
              {(data.sreArtifacts || []).map((art) => <details key={art.name}>
                <summary className="mono">{art.name}</summary>
                <pre className="code-block">{art.kind === 'json' ? JSON.stringify(art.data, null, 2) : art.text}</pre>
              </details>)}
            </div>}
        </section>

        <section className="panel stack tight" aria-label="Effective config">
          <details>
            <summary><strong>Effective watcher config &amp; spec</strong></summary>
            <p className="muted mono" style={{ marginTop: 'var(--space-2)' }}>spec: {task.spec?.path || '—'}</p>
            <pre className="code-block">{JSON.stringify(data.watcherConfig ?? {}, null, 2)}</pre>
          </details>
        </section>
      </div>}
  </Modal>
}
