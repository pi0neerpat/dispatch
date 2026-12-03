import { run } from './process.js'

export async function generateTitle(config, drafts, { slug, idea }) {
  const prompt = 'Return only a memorable title of 2–3 words for the idea below, on one line.\n\n' + idea
  try {
    const { stdout } = await run(config.claudeBin, ['-p', '--model', 'haiku', '--tools', '', prompt], { cwd: config.root })
    const title = stdout.trim().replace(/^["*]+|["*]+$/g, '').trim()
    const current = drafts.get(slug)
    if (/^\S+(?:[ \t]+\S+){1,2}$/.test(title) && title.length <= 160 && !current.title_locked &&
        current.stage !== 'dispatching' && current.stage !== 'dispatched') {
      drafts.update(slug, { title })
    }
  } catch { /* The first six words remain a usable title. */ }
}
