import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkBoard } from '../dist/board.js'
import { routed, resolveTracks, inspectCopper } from '../dist/copper.js'
const end = (ref) => ({ ref, pad: '1' })
const trace = (a, b, layer = 'F.Cu') => ({ from: end(a), to: end(b), bends: [], layer, width: 0.4 })
function crossing() {
  const b = routed(
    checkBoard({
      format: 'polden.pcb/1',
      title: 'Crossing',
      width: 60,
      height: 40,
      nets: ['X', 'Y'].map((n) => ({ names: [n], external: false })),
      parts: [
        ['A', 10, 20, 1],
        ['B', 50, 20, 1],
        ['C', 30, 5, 2],
        ['D', 30, 35, 2],
      ].map(([ref, x, y, net]) => ({
        ref,
        x,
        y,
        marking: 'XP',
        footprint: 'PinHeader_1x01_P2.54mm_Vertical',
        layout: [{ pad: '1', x: 0, y: 0 }],
        pins: [{ role: 'a', label: '1', net, pad: '1', number: 1 }],
      })),
    }),
  )
  return b
}
test('Two copper layers cross without merging nets, one layer reports a short and close parallel tracks report clearance', () => {
  const b = crossing()
  assert.deepEqual(inspectCopper(b).pending, [
    { net: 1, count: 1 },
    { net: 2, count: 1 },
  ])
  b.tracks.push(trace('A', 'B'), trace('C', 'D'))
  const project = checkBoard(b)
  assert.match(inspectCopper(b).errors.join(), /пересечение/)
  assert.deepEqual(b, project)
  b.tracks[1].layer = 'B.Cu'
  assert.deepEqual(inspectCopper(b), { pending: [], errors: [] })
  b.tracks[1].layer = 'F.Cu'
  b.parts[2].x = 16
  b.parts[2].y = 30
  b.parts[3].x = 44
  b.parts[3].y = 30
  b.tracks[1].bends = [
    { x: 16, y: 20.55 },
    { x: 44, y: 20.55 },
  ]
  assert.match(inspectCopper(b).errors.join(), /зазор/)
  b.tracks[1].bends.forEach((p) => (p.y = 20.6))
  assert.deepEqual(inspectCopper(b).errors, [])
})
test('Holes, drills, pads, edges, moved anchors, invalid links and corrupt board files', () => {
  const b = crossing()
  b.tracks = [trace('A', 'B')]
  b.mechanics.holes.push({ x: 20, y: 20, diameter: 3.2 })
  assert.match(inspectCopper(b).errors.join(), /Отверстие/)
  b.parts[2].y = 20
  b.parts[0].x = 0.6
  const report = inspectCopper(b)
  assert.match(report.errors.join(), /край платы/)
  assert.match(report.errors.join(), /C.1/)
  assert.deepEqual(report.pending, [{ net: 2, count: 1 }])
  const saved = checkBoard(JSON.parse(JSON.stringify(b)))
  assert.equal(resolveTracks(saved).tracks[0].points[0].x, 0.6)
  for (const bad of [
    trace('A', 'A'),
    trace('A', 'C'),
    trace('A', 'E'),
    { ...trace('A', 'B'), layer: 'any' },
    { ...trace('A', 'B'), width: -1 },
  ])
    assert.throws(() => checkBoard({ ...b, tracks: [bad] }))
  assert.throws(() => checkBoard({ ...b, rules: { ...b.rules, drill: 1.6 } }))
})
