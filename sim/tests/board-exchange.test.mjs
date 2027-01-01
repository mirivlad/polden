import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { exportBoard, readRouting } from '../dist/kicad.js'
import { checkBoard } from '../dist/board.js'
import { inspectCopper } from '../dist/copper.js'
const source = JSON.parse(await readFile('tests/pcb/divider.ppcb'))
const text = exportBoard(source)
test('KiCad 9 returns placement and track changes without changing the source project or electrical nets', () => {
  const original = structuredClone(source)
  assert.deepEqual(readRouting(source, text), source)
  const changed = text
    .replace('(at 60 20)', '(at 61 20)')
    .replace('(end 54.92 20)', '(end 55.92 20)')
    .replace('(start 65.08 20)', '(start 66.08 20)')
    .replaceAll('85 60', '88 60')
  const locked = structuredClone(source)
  locked.parts[1].locked = true
  assert.deepEqual(readRouting(locked, text), locked)
  assert.throws(() => readRouting(locked, changed), /Зафиксирована позиция R1/)
  const next = readRouting(source, changed)
  assert.equal(next.parts[1].x, 61)
  assert.equal(next.tracks[1].bends[1].x, 88)
  assert.deepEqual(next.nets, source.nets)
  assert.deepEqual(inspectCopper(next), { pending: [], errors: [] })
  assert.deepEqual(source, original)
  const shuffled = text.replace('(start 85 60) (end 70.08 60)', '(start 70.08 60) (end 85 60)')
  assert.deepEqual(readRouting(source, shuffled), source)
})
test('KiCad rejects unrelated nets, changed contacts, unsupported copper and broken routes', () => {
  for (const bad of [
    text.replace('(net 1 "POLDEN_1")', '(net 1 "Other")'),
    text.replace('(pad "2"', '(pad "1"'),
    text.replace('(at 0 -1.27)', '(at 0 -1.28)'),
    text.replace('(drill 0.8)', '(drill 1)'),
    text.replace('(start 85 60)', '(start 85 61)'),
    text.replace('(end 115 80)', '(end 116 80)'),
    text.replace('(center 6 6)', '(center 8 6)'),
    text.replace('(general', '(via (at 0 0)) (general'),
    text.replace('(general', '(zone) (general'),
    text.replace('(width 0.4)', '(width 0.25)'),
    text.replace('(layer "B.Cu") (net 2)', '(layer "B.Cu") (net 3)'),
  ]) {
    assert.notEqual(bad, text)
    assert.throws(() => readRouting(source, bad))
  }
  assert.equal(checkBoard(source).parts[0].x, 20)
  assert.throws(() => exportBoard({ ...source, rules: { ...source.rules, clearance: 5 } }))
})
