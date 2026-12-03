import { failure, httpError, run } from './process.js'

export function specAgent(config, drafts, { timeout = 20 * 60_000 } = {}) {
  const pending = new Map()
  function start(slug, revision) {
    const draft = drafts.get(slug)
    const repo = config.repos.find(({ name }) => name === draft.repo)
    if (draft.mode !== 'spec-first' || !repo) throw httpError(400, 'Select a repo in spec-first mode')
    const retry = draft.stage === 'blocked' && draft.error?.startsWith('Spec: ')
    if (!(revision ? draft.stage === 'review' : draft.stage === 'idea' || retry) || draft.start_at) {
      throw httpError(409, 'Spec drafting is not available in this stage')
    }
    const version = drafts.versions(slug)[0] ?? 0
    const previous = version ? drafts.read(slug, `spec-v${version}.md`) : ''
    const feedback = revision ? [
      `## v${version}`,
      ...revision.comments.map(({ quote, text }) => `> ${quote.replaceAll('\n', '\n> ')}\n\n${text}`),
      revision.note,
    ].filter(Boolean).join('\n\n') : ''
    let history = ''
    try { history = drafts.read(slug, 'feedback.md') } catch (error) { if (error.status !== 404) throw error }
    if (feedback) {
      history += `${feedback}\n\n`
      drafts.write(slug, 'feedback.md', history)
    }
    const drafting = drafts.update(slug, { stage: 'drafting', error: null })
    const controller = new AbortController()
    pending.set(slug, controller)
    const prompt = `Use the write-spec skill to draft a spec for the idea below in this checkout. Do not edit any files or start tasks. Print only the spec in Markdown.\n\nIdea:\n${draft.idea}${previous ? `\n\nPrevious spec:\n${previous}` : ''}${history ? `\n\nReview feedback:\n${history}` : ''}`
    void (async () => {
      try {
        const { stdout } = await run(config.claudeBin, ['-p', '--tools', 'Read,Glob,Grep,Skill', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', prompt], { cwd: repo.path, timeout, signal: controller.signal })
        if (controller.signal.aborted) return
        if (!stdout.trim()) throw new Error('Agent returned an empty spec')
        const file = `spec-v${version + 1}.md`
        drafts.write(slug, file, stdout)
        drafts.update(slug, { stage: 'review', spec_path: file })
      } catch (error) {
        if (!controller.signal.aborted) drafts.update(slug, { stage: 'blocked', error: `Spec: ${failure(error)}` })
      } finally {
        if (pending.get(slug) === controller) pending.delete(slug)
      }
    })().catch(console.error)
    return drafting
  }
  return { start, cancel(slug) {
    const draft = drafts.get(slug)
    const controller = pending.get(slug)
    if (draft.stage !== 'drafting' || !controller) throw httpError(409, 'No active spec draft')
    const restored = drafts.update(slug, { stage: drafts.versions(slug).length ? 'review' : 'idea' })
    controller.abort()
    return restored
  } }
}
