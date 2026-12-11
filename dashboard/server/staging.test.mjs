import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import matter from 'gray-matter'
import { fake, fixture, serveTest, waitFor } from './test-fixture.mjs'

const now = () => new Date(2026, 5, 1, 12)

test('AS8: a draft round-trips in Markdown; same-second slugs and patch validation', async (t) => {
  const config = fixture(t)
  const { request, drafts } = await serveTest(t, config, { now })
  const one = await request('/drafts', 'POST', { idea: 'Keep this original idea' }, 201)
  const two = await request('/drafts', 'POST', { idea: 'And this one' }, 201)
  assert.match(one.slug, /^20260601-120000-[a-z0-9]{4}$/)
  assert.notEqual(one.slug, two.slug)
  assert.equal((await request('/drafts')).length, 2)
  await request(`/drafts/${one.slug}`, 'PATCH', { stage: 'dispatched' }, 400)
  const { data, content } = matter(readFileSync(drafts.path(one.slug, 'draft.md')))
  assert.deepEqual(Object.keys(data).sort(), 'title title_locked stage mode repo needs start_at spec_path cwf_task error agent created'.split(' ').sort())
  assert.equal(content.trim(), one.idea)
})

test('AS10: generated title persists; an in-flight title cannot overwrite a rename', async (t) => {
  const config = fixture(t)
  const gate = join(config.root, 'release-title')
  fake(config.claudeBin, `if (!process.argv.includes('haiku')) process.exit(1); const gate = ${JSON.stringify(gate)}; const iv = setInterval(() => { if (fs.existsSync(gate)) { clearInterval(iv); console.log('Golden Finch'); fs.appendFileSync(gate, 'done\\n'); } }, 10);`)
  const { request, drafts } = await serveTest(t, config)
  const first = await request('/drafts', 'POST', { idea: 'First capture' }, 201)
  const second = await request('/drafts', 'POST', { idea: 'Second capture' }, 201)
  await request(`/drafts/${second.slug}`, 'PATCH', { title: 'Hand written' })
  await import('node:fs').then(({ writeFileSync }) => writeFileSync(gate, ''))
  await waitFor(() => drafts.get(first.slug).title === 'Golden Finch' && readFileSync(gate, 'utf8') === 'done\ndone\n')
  await request(`/drafts/${first.slug}`, 'PATCH', { idea: 'Edited first capture' })
  assert.equal(drafts.get(first.slug).title, 'Golden Finch')
  assert.equal(drafts.get(second.slug).title, 'Hand written')
  assert.equal(drafts.get(second.slug).title_locked, true)
})

test('AS11: spec-first dispatch uses spec.md, and an idea with a spec is ready', async (t) => {
  const config = fixture(t)
  fake(config.cwfBin, 'process.exit(0)')
  const { request, drafts } = await serveTest(t, config, { now })
  const { slug } = await request('/drafts', 'POST', { idea: 'Ship from the live spec' }, 201)
  const path = `/drafts/${slug}`
  await request(path, 'PATCH', { mode: 'spec-first', repo: 'fixture' })
  await request(`${path}/dispatch`, 'POST', { repo: 'fixture' }, 409)
  drafts.write(slug, 'spec-v1.md', '# Old checkpoint\n')
  await request(`${path}/spec`, 'PUT', { content: '# Live spec\n' })
  const result = await request(`${path}/dispatch`, 'POST', { repo: 'fixture' })
  assert.equal(result.stage, 'dispatched')
  assert.equal(readFileSync(result.spec_path, 'utf8'), '# Live spec\n')
})
