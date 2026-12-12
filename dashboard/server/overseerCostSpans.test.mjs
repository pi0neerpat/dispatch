import assert from 'node:assert/strict'
import { test } from 'node:test'
import { costSpans } from '../src/overseer/costSpans.js'

test('cost spans follow session boundaries, including overlapping and active sessions', () => {
  const points = [{ elapsed: 4, costUsd: 1 }, { elapsed: 10, costUsd: 2 }]
  const build = { start: 2, end: 6, phase: 'build' }
  const verify = { start: 3, end: 5, phase: 'verify' }
  const review = { start: 8, end: null, phase: 'review', active: true }
  const spans = [...costSpans(points, [build, verify, review], 12)]
  assert.deepEqual(spans.map(({ start, end, costUsd, session }) => [start, end, costUsd, session?.phase]), [
    [0, 2, 0, undefined],
    [2, 3, 0, 'build'],
    [3, 4, 0, 'verify'],
    [4, 5, 1, 'verify'],
    [5, 6, 1, 'build'],
    [6, 8, 1, undefined],
    [8, 10, 1, 'review'],
    [10, 12, 2, 'review'],
  ])
})
