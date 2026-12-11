import { useQuery } from '@tanstack/react-query'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api } from '../lib/api.js'
import { Badge } from '../components/ui/index.jsx'

const shortSha = (sha) => typeof sha === 'string' && sha.length >= 7 ? sha.slice(0, 7) : (sha || '—')
const shortHome = (p) => typeof p === 'string' ? p.replace(/^.*\/(?=\.[^/]+$)/, '~/') : String(p || '—')
const shortTime = (iso) => iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
const fmtBytes = (b) => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GiB` : b >= 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1)} MiB` : `${(b / 1024).toFixed(1)} KiB`

function telemetryDetail(ev) {
  const parts = []
  if (ev.tokens) parts.push(`${(ev.tokens / 1e6).toFixed(1)}M tok`)
  if (ev.bounces != null) parts.push(`${ev.bounces} bounces`)
  if (ev.bytes_freed) parts.push(`freed ${fmtBytes(ev.bytes_freed)}`)
  if (ev.action) parts.push(ev.action)
  if (ev.top_signature) parts.push(ev.top_signature)
  return parts.join(' · ') || '—'
}

export default function SystemTab() {
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['cwf-system'],
    queryFn: () => api('/cwf/system'),
    refetchInterval: 15_000,
  })

  if (isPending) return <p role="status" className="muted">Loading CWF system observability…</p>
  if (isError) return <p role="alert" className="error">{error.message}</p>

  const health = data?.health
  const daemons = Object.entries(health?.daemons ?? {})
  const kernelEvents = [...(data?.kernel?.events ?? [])].reverse()
  const mirrorErrors = kernelEvents.filter((e) => typeof e.forgejo_mirror === 'string' && /error|fatal/i.test(e.forgejo_mirror))
  const pool = data?.repos?._default?.codex_homes ?? (data?.repos?._default?.codex_home ? [data.repos._default.codex_home] : [])
  const cooldowns = data?.codexCooldowns ?? {}
  const sre = data?.sre ?? {}
  const telemetry = [...(data?.telemetry ?? [])].reverse()

  return <div className="stack system-tab">
    {/* Section A: Layer 0 Kernel, Releases, Daemons & Codex Pool */}
    <section className="panel stack" aria-labelledby="sys-kernel-heading">
      <div className="row spread wrap">
        <h2 id="sys-kernel-heading">Layer 0 Kernel, Releases &amp; Daemons</h2>
        <div className="row tight wrap">
          <Badge className={health?.ok ? 'badge--ok' : 'badge--warn'}>{health?.ok ? 'healthy' : 'degraded / unavailable'}</Badge>
          {health?.anchor_ok === false && <Badge className="badge--warn">anchor mismatch</Badge>}
          <Badge>current {shortSha(data?.releases?.current || health?.current_sha)}</Badge>
          <Badge>lkg {shortSha(data?.releases?.lkg || health?.lkg_sha)}</Badge>
          {health?.canary && <Badge className="badge--warn">canary active</Badge>}
          {health?.supervisor && <Badge>tick {health.supervisor.last_tick_ms}ms · {health.supervisor.active_count} active</Badge>}
          {health?.disk && <Badge className={health.disk.low_disk ? 'badge--warn' : ''}>{health.disk.free_gib} GiB free</Badge>}
        </div>
      </div>

      {mirrorErrors.length > 0 && <p className="warn-banner">
        Forgejo mirror reported errors on {mirrorErrors.length} recent deploy{mirrorErrors.length === 1 ? '' : 's'} (latest: {shortSha(mirrorErrors[0].sha)}).
      </p>}

      <div className="sys-grid">
        <div className="stack tight">
          <h3>LaunchAgents ({daemons.length})</h3>
          {daemons.length === 0 ? <p className="muted">No daemon telemetry available.</p> :
            <div className="scroll-table">
              <table className="sys-table">
                <thead><tr><th>Daemon</th><th>State</th><th>Restarts</th><th>Note</th></tr></thead>
                <tbody>
                  {daemons.map(([name, d]) => <tr key={name}>
                    <td className="mono">{name.replace(/^com\.clauffice\./, '')}</td>
                    <td><Badge className={d.ok ? 'badge--ok' : 'badge--warn'}>{d.ok ? 'ok' : 'down'}</Badge></td>
                    <td className="mono">{d.restarts ?? 0}{d.failed_restarts ? ` (${d.failed_restarts} fail)` : ''}</td>
                    <td className="muted mono">{d.last_error || (d.exhausted ? 'exhausted' : d.detail || '—')}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>}
        </div>

        <div className="stack tight">
          <h3>Codex Failover Pool &amp; Cooldowns</h3>
          {pool.length === 0 && Object.keys(cooldowns).length === 0 ? <p className="muted">No Codex pool or cooldowns recorded.</p> :
            <div className="scroll-table">
              <table className="sys-table">
                <thead><tr><th>Profile</th><th>Status</th><th>Reset / Task</th></tr></thead>
                <tbody>
                  {[...new Set([...pool, ...Object.keys(cooldowns)])].map((home) => {
                    const cd = cooldowns[home]
                    const active = cd?.reset_at && Date.parse(cd.reset_at) > Date.now()
                    return <tr key={home}>
                      <td className="mono">{shortHome(home)}</td>
                      <td><Badge className={active ? 'badge--warn' : 'badge--ok'}>{active ? 'cooldown' : 'ready'}</Badge></td>
                      <td className="muted mono">{cd ? `${shortTime(cd.reset_at)} · ${cd.task_id || ''}` : '—'}</td>
                    </tr>
                  })}
                </tbody>
              </table>
            </div>}
          <h3>Staged Releases ({data?.releases?.staged?.length ?? 0})</h3>
          <div className="row wrap tight">
            {(data?.releases?.staged ?? []).map((r) => <Badge key={r.sha} className={r.sha === data?.releases?.current ? 'badge--ok' : ''}>
              {shortSha(r.sha)}{r.sha === data?.releases?.current ? ' · live' : ''}{r.sha === data?.releases?.lkg ? ' · lkg' : ''}
            </Badge>)}
            {(data?.releases?.staged ?? []).length === 0 && <span className="muted">None staged</span>}
          </div>
        </div>
      </div>

      <details open={mirrorErrors.length > 0}>
        <summary><strong>Recent Layer 0 deploy events ({kernelEvents.length})</strong></summary>
        {kernelEvents.length === 0 ? <p className="muted" style={{ marginTop: 'var(--space-2)' }}>No kernel events recorded.</p> :
          <div className="scroll-table" style={{ marginTop: 'var(--space-2)' }}>
            <table className="sys-table">
              <thead><tr><th>Time</th><th>Event</th><th>Release</th><th>Details</th></tr></thead>
              <tbody>
                {kernelEvents.slice(0, 12).map((ev, i) => <tr key={i}>
                  <td className="mono nowrap muted">{shortTime(ev.at)}</td>
                  <td><Badge className={ev.type?.includes('rollback') ? 'badge--warn' : ev.type === 'deploy_promoted' ? 'badge--ok' : ''}>{ev.type}</Badge></td>
                  <td className="mono">{shortSha(ev.sha)}</td>
                  <td className="mono">{ev.forgejo_mirror && /error|fatal/i.test(ev.forgejo_mirror)
                    ? `⚠ mirror: ${ev.forgejo_mirror.split('\n')[0].slice(0, 90)}`
                    : ev.heartbeats != null ? `${ev.heartbeats} heartbeats` : ev.previous_sha ? `from ${shortSha(ev.previous_sha)}` : '—'}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
      </details>
    </section>

    {/* Section B: Gear 2 Frontier SRE & Self-Surgery */}
    <section className="panel stack" aria-labelledby="sys-sre-heading">
      <div className="row spread wrap">
        <h2 id="sys-sre-heading">Gear 2 Frontier SRE &amp; Self-Surgery</h2>
        <div className="row tight wrap">
          <Badge className={sre.selfFixes24h >= sre.selfFixLimit24h ? 'badge--warn' : 'badge--ok'}>
            self-fixes 24h: {sre.selfFixes24h ?? 0} / {sre.selfFixLimit24h ?? 3}
          </Badge>
          <Badge className={sre.haltedByRollback ? 'badge--warn' : 'badge--ok'}>
            {sre.haltedByRollback ? 'halted by rollback' : 'auto-merge armed'}
          </Badge>
          <Badge>incidents: {health?.incidents?.open ?? 0} open · {health?.incidents?.parked ?? 0} parked</Badge>
        </div>
      </div>

      <div className="sys-grid">
        <div className="stack tight">
          <h3>Autonomous Self-Fix Ledger ({sre.selfFixes?.length ?? 0})</h3>
          {!(sre.selfFixes?.length) ? <p className="muted">No autonomous cwf-sre/* merges recorded yet.</p> :
            <div className="scroll-table">
              <table className="sys-table">
                <thead><tr><th>Time</th><th>SHA</th><th>PR / Note</th></tr></thead>
                <tbody>
                  {[...sre.selfFixes].reverse().map((fix, i) => <tr key={i}>
                    <td className="mono nowrap muted">{shortTime(fix.at || fix.merged_at)}</td>
                    <td className="mono">{shortSha(fix.merged_sha || fix.sha)}</td>
                    <td className="mono">{fix.pr ? `PR #${fix.pr}` : fix.task_id || '—'}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>}
        </div>

        <div className="stack tight">
          <h3>Host Runbook (150-line cap)</h3>
          {!sre.runbook ? <p className="muted">No SRE runbook lessons recorded yet (runbook.md not created).</p> :
            <article className="markdown runbook-box">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{sre.runbook.text}</ReactMarkdown>
            </article>}
        </div>
      </div>
    </section>

    {/* Section C: Telemetry, Retros, Repo Config/Drift & Silent Logs */}
    <section className="panel stack" aria-labelledby="sys-telemetry-heading">
      <div className="row spread wrap">
        <h2 id="sys-telemetry-heading">Telemetry, Retros, Repo Config &amp; Logs</h2>
        <div className="row tight wrap">
          <Badge>{telemetry.length} telemetry events</Badge>
          {data?.stepins && <Badge>step-ins (30d): {data.stepins.total}</Badge>}
        </div>
      </div>

      <div className="sys-grid">
        <div className="stack tight">
          <h3>Recent Telemetry</h3>
          {telemetry.length === 0 ? <p className="muted">No telemetry events recorded.</p> :
            <div className="scroll-table">
              <table className="sys-table">
                <thead><tr><th>Time</th><th>Type</th><th>Task</th><th>Detail</th></tr></thead>
                <tbody>
                  {telemetry.slice(0, 15).map((ev, i) => <tr key={i}>
                    <td className="mono nowrap muted">{shortTime(ev.at)}</td>
                    <td><Badge className={ev.type?.includes('pause') || ev.type?.includes('warn') ? 'badge--warn' : ''}>{ev.type}</Badge></td>
                    <td className="mono">{ev.task_id || ev.repo_key || '—'}</td>
                    <td className="mono muted">{telemetryDetail(ev)}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>}
        </div>

        <div className="stack tight">
          <h3>Weekly Retro</h3>
          {data?.weeklyRetro ? <pre className="code-block">{data.weeklyRetro.text.trim()}</pre> :
            <p className="muted">No weekly-retro.txt generated yet.</p>}
          <h3>Human Step-ins (since {data?.stepins?.since || '30d'})</h3>
          {!data?.stepins?.rows?.length ? <p className="muted">No step-ins recorded in window.</p> :
            <div className="row wrap tight">
              {data.stepins.rows.map((r) => <Badge key={r.cause}>{r.cause}: {r.count}</Badge>)}
            </div>}
        </div>
      </div>

      <div className="stack tight">
        <h3>Effective Repo Config &amp; Weekly Drift</h3>
        {(data?.repoDefaults ?? []).length === 0 ? <p className="muted">No repositories configured in Dispatch.</p> :
          <div className="scroll-table">
            <table className="sys-table">
              <thead><tr><th>Repo</th><th>Kind</th><th>Evidence</th><th>Harnesses (b/v/r)</th><th>Suites</th></tr></thead>
              <tbody>
                {data.repoDefaults.map(({ name, defaults }) => {
                  const h = defaults?.harness
                  return <tr key={name}>
                    <td className="mono"><strong>{name}</strong></td>
                    <td className="mono muted">{defaults?.kind || '—'}</td>
                    <td className="mono">{defaults?.evidence_mode || '—'}</td>
                    <td className="mono">{h ? `${h.build}/${h.verify}/${h.review}` : '—'}</td>
                    <td className="mono muted">{defaults?.suites?.length ? defaults.suites.map((s) => typeof s === 'string' ? s : s.name || s.id).join(', ') : '—'}</td>
                  </tr>
                })}
              </tbody>
            </table>
          </div>}
        {data?.drift && <pre className="code-block">{data.drift}</pre>}
      </div>

      <div className="sys-grid">
        {[['hook-errors.log', data?.logs?.hookErrors], ['needs-human.log', data?.logs?.needsHuman]].map(([label, log]) => (
          <details key={label} className="panel">
            <summary className="row spread">
              <strong className="mono">{label}</strong>
              <span className="muted mono">{log?.exists ? `${fmtBytes(log.bytes)} · ${shortTime(log.updatedAt)}` : 'not present'}</span>
            </summary>
            {log?.tail?.length ? <pre className="code-block" style={{ marginTop: 'var(--space-2)' }}>{log.tail.join('\n')}</pre> :
              <p className="muted" style={{ marginTop: 'var(--space-2)' }}>Empty.</p>}
          </details>
        ))}
      </div>
    </section>
  </div>
}
