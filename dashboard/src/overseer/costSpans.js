export function* costSpans(points, sessions, total) {
  const boundaries = [
    ...points.map((point) => ({ elapsed: point.elapsed, point })),
    ...sessions.flatMap((session) => {
      const { start, end = null, active } = session
      const finish = end ?? (active ? total : start)
      return Number.isFinite(start) && finish > start
        ? [{ elapsed: start, session }, { elapsed: finish, session, finished: true }]
        : []
    }),
    { elapsed: total },
  ].sort((a, b) => a.elapsed - b.elapsed)

  const running = new Set()
  let start = 0
  let costUsd = 0
  for (const { elapsed, point, session, finished } of boundaries) {
    const end = Math.min(elapsed, total)
    if (end > start) {
      yield { start, end, costUsd, session: [...running].at(-1) }
      start = end
    }
    if (point) costUsd = point.costUsd
    if (finished) running.delete(session)
    else if (session) running.add(session)
  }
}
