import { dispatchReady } from './dispatch.js'

export function scheduler(drafts, dispatch, now = () => new Date()) {
  let active
  function tick() {
    if (!active) {
      active = Promise.all(drafts.list().filter((draft) => dispatchReady(draft, drafts.spec(draft.slug)) && draft.start_at && Date.parse(draft.start_at) <= now().getTime())
        .map((draft) => dispatch(draft.slug, { repo: draft.repo, start_at: draft.start_at }).catch(console.error)))
        .finally(() => { active = undefined })
    }
    return active
  }
  return { tick, start: () => setInterval(() => { void tick().catch(console.error) }, 60_000) }
}
