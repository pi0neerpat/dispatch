export function taskFor(snapshot, id) {
  if (!id) return
  const matches = (task) => task.key?.endsWith(`/${id}`)
  return snapshot?.tasks?.find(matches) ?? snapshot?.cleared?.find(matches)
}

export function isTaskDone(task) {
  if (!task?.state) return false
  if (task.state === 'terminal') return task.outcome !== 'cancelled'
  return ['cleanup', 'done', 'merged'].includes(task.state)
}

export function taskStatusLabel(task) {
  if (!task?.state) return ''
  if (task.state === 'active' && task.step) return `active · ${task.step}`
  if (task.state === 'terminal' && task.outcome) return `terminal · ${task.outcome}`
  return task.state
}
