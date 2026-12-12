import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayName } from '../src/overseer/displayName.js'
import { elapsedPosition } from '../src/overseer/elapsedPosition.js'

test('workflow names replace hyphens and omit a leading date', () => {
  assert.equal(displayName('20261121-feat-menubar-appearance'), 'feat menubar appearance')
  assert.equal(displayName('2026-12-11-overseer-cost'), 'overseer cost')
  assert.equal(displayName('2026 12-11-website-downloads-spec'), 'website downloads spec')
  assert.equal(displayName('2026 12-11-note-styles-combined-spec'), 'note styles combined spec')
  assert.equal(displayName('plain-name'), 'plain name')
  assert.equal(displayName('20261121-'), '20261121-')
})

test('cost checkpoints leave width proportional to elapsed idle time', () => {
  const x = (seconds) => elapsedPosition(seconds, 100, 50, 250)
  assert.equal(x(10) - x(5), 10)
  assert.equal(x(80) - x(10), 140)
  assert.equal(x(100) - x(80), 40)
  assert.equal(x(-1), 50)
  assert.equal(x(101), 250)
})
