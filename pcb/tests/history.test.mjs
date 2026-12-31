import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoardHistory } from '../dist/history.js'
import { blank } from '../dist/project.js'
test('History stores completed edits only, preserves saved state and drops a divergent future', () => {
  const h = new BoardHistory()
  const b = blank()
  h.reset(b, true)
  assert.equal(h.record(b), false)
  b.width = 140
  assert.ok(h.record(b))
  assert.ok(h.dirty)
  assert.equal(h.step(-1).width, 100)
  assert.ok(!h.dirty)
  assert.equal(h.step(1).width, 140)
  h.markSaved()
  h.step(-1)
  h.record(blank('Новый проект'))
  assert.ok(!h.canRedo && h.dirty)
})
test('Undo and redo keep the same state when optional fields were added out of schema order', () => {
  const h = new BoardHistory()
  const b = blank()
  h.reset(b, true)
  b.parts.push({ ref: 'R1', marking: 'R', pins: [], x: 10, y: 15, locked: true })
  h.record(b)
  h.step(-1)
  const restored = h.step(1)
  assert.equal(h.record(restored), false)
  assert.equal(h.step(-1).parts.length, 0)
})
