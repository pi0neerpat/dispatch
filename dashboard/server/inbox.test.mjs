import assert from 'node:assert/strict'
import { test } from 'node:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, serveTest } from './test-fixture.mjs'

test('AS18: inbox URL is null without a key and encodes keys without caching', async (t) => {
  const config = fixture(t)
  const { request, url } = await serveTest(t, config)
  assert.deepEqual(await request('/inbox-url'), { url: null })
  writeFileSync(join(config.cwfStateRoot, 'workflows', 'inbox-key'), 'fake&test?\n')
  const response = await fetch(`${url}/inbox-url`)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { url: 'http://127.0.0.1:7788/?key=fake%26test%3F' })
})
