import test from 'node:test'
import assert from 'node:assert/strict'
import { duration } from '../src/overseer/duration.js'

test('formats durations in whole hours and minutes', () => {
  assert.equal(duration(0), '0min')
  assert.equal(duration(59), '0min')
  assert.equal(duration(1500), '25min')
  assert.equal(duration(19500), '5h 25min')
  assert.equal(duration(NaN), 'Unknown')
})
