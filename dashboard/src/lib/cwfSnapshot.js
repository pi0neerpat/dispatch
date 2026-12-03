export function taskFor(snapshot, id) {
  if (!id) return
  const matches = (task) => task.key?.endsWith(`/${id}`)
  return snapshot?.tasks?.find(matches) ?? snapshot?.cleared?.find(matches)
}
