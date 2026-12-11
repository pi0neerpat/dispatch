import { isTaskDone } from '../lib/cwfSnapshot.js'

const sreSteps = new Set(['sre', 'sre_gate', 'sre_deploy'])

export const phases = ['Implement', 'Verify', 'Review', 'Done']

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
    ink: inspected ? 'inspecting' : attention ? 'attention' : sre ? 'sre' : complete || cancelled ? 'done' : 'working',
    status: cancelled ? 'Cancelled' : complete ? 'Complete' : attention ? 'Needs attention' : 'Working',
    glyph: cancelled ? '×' : complete ? '✓' : attention ? '▲' : '●',
  }
}
