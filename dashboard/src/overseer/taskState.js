import { isTaskDone } from '../lib/cwfSnapshot.js'

const sreSteps = new Set(['sre', 'sre_gate', 'sre_deploy'])

export const phases = ['Implement', 'Verify', 'Review', 'Done']

export function detailStatus(task, { inspected, sre }) {
  if (task.state === 'cancelled' || task.outcome === 'cancelled') return 'Cancelled'
  if (task.state === 'failed' || task.outcome === 'failed') return 'Failed'
  if (task.state === 'cleanup' || (task.step === 'cleanup' && task.state === 'active')) return 'Cleaning up'
  if (isTaskDone(task)) return 'Complete'
  if (task.state === 'blocked') return 'Blocked'
  if (['ready_for_human', 'product_review_ready'].includes(task.state) || task.needs?.level === 'review') return 'Awaiting approval'
  if (task.state === 'paused' || task.needs?.level === 'alert') return 'Needs attention'
  if (inspected) return 'Inspecting'
  if (sre) return 'SRE active'
  if (task.state === 'queued') return 'Queued'
  const step = task.step ?? task.state
  if (['fixing', 'product_feedback', 'review_fix'].includes(step) || (step === 'build' && task.reviewFix)) return 'Review fix'
  if (step === 'design_audit') return 'Design audit'
  if (/verify|verifying/.test(step)) return 'Verifying'
  if (/review|approved_landing/.test(step)) return 'Reviewing'
  return /active|build|implement/.test(step) ? 'Building' : 'Queued'
}

export function taskState(task, inspecting) {
  const cancelled = task.state === 'cancelled' || (task.state === 'terminal' && task.outcome === 'cancelled')
  const complete = isTaskDone(task)
  const attention = ['alert', 'review'].includes(task.needs?.level)
  const sre = task.state === 'active' && sreSteps.has(task.step)
  const inspected = inspecting.has(task.key)
  const step = task.step ?? task.state
  const workflowStep = sreSteps.has(step)
    ? task.dots?.findLast((dot) => dot.cls !== 'sre')?.state
    : step
  const phase = complete || cancelled || workflowStep === 'cleanup' ? 3
    : /review|design_audit|approved_landing/.test(workflowStep) ? 2
      : /verify|verifying/.test(workflowStep) ? 1 : 0
  return {
    phase, inspected, sre,
    ink: inspected ? 'inspecting' : task.needs?.level === 'review' ? 'approval'
      : attention ? 'attention' : sre ? 'sre' : complete || cancelled ? 'done' : 'working',
    status: cancelled ? 'Cancelled' : complete ? 'Complete' : attention ? 'Needs attention' : 'Working',
    glyph: cancelled ? '×' : complete ? '✓' : attention ? '▲' : '●',
  }
}
