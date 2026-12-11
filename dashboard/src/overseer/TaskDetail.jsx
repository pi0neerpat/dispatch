import { Activity } from 'lucide-react'
import { phases, taskState } from './taskState.js'

export default function TaskDetail({ task, inspecting, returning }) {
  const { phase, glyph, status, sre, inspected } = taskState(task, inspecting)
  const link = task.click?.kind === 'pr' && /^https?:\/\//i.test(task.click.target) ? task.click.target : null
  const mark = glyph === '▲' ? 'attention' : glyph === '●' ? 'working' : 'done'
  return <section className="overseer-detail" aria-label="Workflow detail" aria-hidden={returning || undefined}>
    <div className="overseer-status-mark" role="img" data-ink={mark}
      aria-label={[status, inspected && 'Overseer inspecting', sre && 'SRE active'].filter(Boolean).join(', ')}>
      {inspected && <i className="overseer-inspecting-ring" />}
      {sre && <i className="overseer-sre-ring" />}
      <span aria-hidden="true">{glyph}</span>
    </div>
    <div className="overseer-motion" aria-hidden="true">
      {phase === 1 && <div className="overseer-sweep">
        <Activity size={160} preserveAspectRatio="none" strokeWidth={0.55} />
        <i />
      </div>}
      {phase === 2 && <div className="overseer-plates"><i /><i /></div>}
      {phase === 3 && <div className="overseer-sheets"><i /><i /><i /></div>}
    </div>
    <ol className="overseer-phases" aria-label="Workflow phases">
      {phases.map((name, index) => <li key={name} aria-label={name} aria-current={phase === index ? 'step' : undefined}
        data-ink={phase === index ? mark : undefined}><span aria-hidden="true">{index === phase ? glyph : index < phase ? '✓' : '·'}</span></li>)}
    </ol>
    {link && <a className="overseer-pr" href={link} target="_blank" rel="noreferrer"
      aria-label="Open pull request" tabIndex={returning ? -1 : undefined}>↗</a>}
  </section>
}
