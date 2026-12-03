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
  assert.deepEqual(Object.keys(data).sort(), 'title title_locked stage mode repo needs start_at spec_path cwf_task error created'.split(' ').sort())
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

test('AS11: specs require a repo, use its cwd, preserve versions and feedback', async (t) => {
  const config = fixture(t)
  const runs = join(config.root, 'claude-runs')
  fake(config.claudeBin, `if (process.argv.includes('haiku')) process.exit(0); const prompt = process.argv.at(-1); fs.appendFileSync(${JSON.stringify(runs)}, JSON.stringify({ cwd: process.cwd(), prompt }) + '\\n'); console.log(prompt.includes('Review feedback:') ? '# Updated spec' : '# Original spec');`)
  const { request, drafts } = await serveTest(t, config)
  const { slug } = await request('/drafts', 'POST', { idea: 'Draft a complete spec' }, 201)
  const path = `/drafts/${slug}`
  await request(path, 'PATCH', { mode: 'spec-first' })
  await request(`${path}/spec`, 'POST', {}, 400)
  await request(path, 'PATCH', { repo: 'fixture' })
  assert.equal((await request(`${path}/spec`, 'POST', {}, 202)).stage, 'drafting')
  await waitFor(() => drafts.get(slug).stage === 'review')
  assert.equal(await request(`${path}/specs/1`), '# Original spec\n')
  await request(`${path}/feedback`, 'POST', { comments: [{ quote: 'Original spec', text: 'Clarify the first step' }], note: 'Make it shorter' }, 202)
  await waitFor(() => drafts.get(slug).stage === 'review')
  assert.equal(await request(`${path}/specs/2`), '# Updated spec\n')
  assert.equal(await request(`${path}/specs/1`), '# Original spec\n')
  assert.match(drafts.read(slug, 'feedback.md'), /## v1\n\n> Original spec\n\nClarify the first step\n\nMake it shorter/)
  const [initial, revision] = readFileSync(runs, 'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(initial.cwd, config.repos[0].path)
  assert.match(initial.prompt, /write-spec skill/)
  assert.match(revision.prompt, /Previous spec:\n# Original spec[\s\S]*Clarify the first step[\s\S]*Make it shorter/)
})

test('AS11: spec timeout blocks and cancellation returns a first draft to Ideas', async (t) => {
  const config = fixture(t)
  fake(config.claudeBin, `if (!process.argv.includes('haiku')) setTimeout(() => console.log('# Too late'), 30000);`)
  const { request, drafts } = await serveTest(t, config, { timeout: 100 })
  const { slug } = await request('/drafts', 'POST', { idea: 'Cancel or expire' }, 201)
  const path = `/drafts/${slug}`
  await request(path, 'PATCH', { mode: 'spec-first', repo: 'fixture' })
  await request(`${path}/spec`, 'POST', {}, 202)
  assert.equal((await request(`${path}/spec/cancel`, 'POST', {})).stage, 'idea')
  await request(`${path}/spec`, 'POST', {}, 202)
  await waitFor(() => drafts.get(slug).stage === 'blocked')
  assert.match(drafts.get(slug).error, /timed out|SIGKILL/i)
  assert.deepEqual(drafts.versions(slug), [])
})
