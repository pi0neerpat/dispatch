import { randomInt, randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import matter from 'gray-matter'
import { httpError } from './process.js'

const slugPattern = /^\d{8}-\d{6}-[a-z0-9]{4}$/
export const localDate = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19)
export const initialTitle = (idea) => idea.trim().split(/\s+/).slice(0, 6).join(' ').slice(0, 160)

export function atomicWrite(file, contents) {
  const temp = join(dirname(file), `.${randomUUID()}.tmp`)
  try {
    writeFileSync(temp, contents, { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } finally { rmSync(temp, { force: true }) }
}

export function store(directory, now = () => new Date()) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const dir = (slug) => {
    if (!slugPattern.test(slug)) throw httpError(404, 'Draft not found')
    return join(directory, slug)
  }
  const path = (slug, file) => join(dir(slug), file)
  const read = (slug, file) => {
    try { return readFileSync(path(slug, file), 'utf8') }
    catch (error) { if (error.code === 'ENOENT') throw httpError(404, 'Draft or file not found'); throw error }
  }
  const get = (slug) => {
    // Passing a Buffer avoids gray-matter's process-wide string parse cache.
    const { data, content } = matter(Buffer.from(read(slug, 'draft.md')))
    return { ...data, slug, idea: content.replace(/\n$/, '') }
  }
  const save = ({ slug, idea, ...data }) => {
    atomicWrite(path(slug, 'draft.md'), matter.stringify(`${idea}\n`, data))
    return { ...data, slug, idea }
  }
  const optional = (slug, file) => {
    try { return read(slug, file) } catch (error) { if (error.status === 404) return ''; throw error }
  }
  const versions = (slug) => readdirSync(dir(slug)).flatMap((name) => {
    const match = /^spec-v([1-9]\d*)\.md$/.exec(name)
    return match ? [+match[1]] : []
  }).sort((a, b) => b - a)
  return {
    path, get, save, read, optional, versions,
    write: (slug, file, content) => atomicWrite(path(slug, file), content),
    append: (slug, file, content) => appendFileSync(path(slug, file), content, { mode: 0o600 }),
    remove: (slug, file) => rmSync(path(slug, file), { force: true }),
    // spec.md is the live spec; legacy drafts only have spec-v<N>.md checkpoints.
    spec: (slug) => optional(slug, 'spec.md') || (versions(slug).length ? read(slug, `spec-v${versions(slug)[0]}.md`) : ''),
    update: (slug, changes) => save({ ...get(slug), ...changes }),
    list: () => readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && slugPattern.test(entry.name))
      .flatMap(({ name }) => { try { return [get(name)] } catch (error) { if (error.status === 404) return []; throw error } })
      .sort((a, b) => b.created.localeCompare(a.created)),
    create(idea) {
      const created = localDate(now())
      const stamp = created.replace(/[-:]/g, '').replace('T', '-')
      for (;;) {
        const slug = `${stamp}-${randomInt(36 ** 4).toString(36).padStart(4, '0')}`
        try { mkdirSync(dir(slug), { mode: 0o700 }) }
        catch (error) { if (error.code === 'EEXIST') continue; throw error }
        try {
          return save({ slug, idea, title: initialTitle(idea), title_locked: false, stage: 'idea',
            mode: 'direct', repo: null, needs: [], start_at: null, spec_path: null, cwf_task: null, error: null, agent: null, created })
        } catch (error) { rmSync(dir(slug), { recursive: true, force: true }); throw error }
      }
    },
  }
}
