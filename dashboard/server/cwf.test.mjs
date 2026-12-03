import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fake, fixture, serveTest } from './test-fixture.mjs'

test('AS7: defaults passed through from the CLI; failed or invalid output returns null', async (t) => {
  const config = fixture(t)
  const { request } = await serveTest(t, config)
  assert.equal(await request('/cwf/defaults'), null)
  fake(config.cwfBin, 'process.exit(1)')
  assert.equal(await request('/cwf/defaults'), null)
  fake(config.cwfBin, 'console.log("invalid")')
  assert.equal(await request('/cwf/defaults'), null)
  fake(config.cwfBin, `if (process.argv.slice(2).join(' ') !== 'defaults --json') process.exit(1); console.log(JSON.stringify({ verify_model: 'fixture-model' }))`)
  assert.deepEqual(await request('/cwf/defaults'), { verify_model: 'fixture-model' })
})
