import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadConfig } from './config.js'
import { fixture } from './test-fixture.mjs'

test('AS2: local config wins, paths are expanded, binaries are absolute', (t) => {
  const { root } = fixture(t)
  writeFileSync(join(root, 'config.json'), JSON.stringify({ port: 9000, repos: [{ name: 'base', path: '.' }], cwfBin: '~/bin/cwf' }))
  writeFileSync(join(root, 'config.local.json'), JSON.stringify({ port: 9001, repos: [{ name: 'local', path: '~/project' }], claudeBin: '/usr/local/bin/claude' }))
  const config = loadConfig(root)
  assert.equal(config.port, 9001)
  assert.equal(config.inboxPort, 7788)
  assert.equal(config.repos[0].name, 'local')
  assert.equal(config.repos[0].path, join(homedir(), 'project'))
  assert.equal(config.cwfBin, join(homedir(), 'bin/cwf'))
  assert.equal(config.stagingDir, join(root, 'staging'))
  writeFileSync(join(root, 'config.local.json'), '{"cwfBin":"cwf"}')
  assert.throws(() => loadConfig(root), /cwfBin must be absolute/)
})
