export const duration = (seconds) => {
  if (!Number.isFinite(seconds)) return 'Unknown'
  const totalMinutes = Math.floor(seconds / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return hours ? `${hours}h ${minutes}min` : `${minutes}min`
}
