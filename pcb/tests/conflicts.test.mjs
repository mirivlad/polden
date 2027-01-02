import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { copperChange, inspectCopper, resolveTracks, routed } from '../dist/copper.js'
import { checkBoard } from '../dist/board.js'
import { reconnect, moveHandle, withPath } from '../dist/angles.js'

const divider = checkBoard(JSON.parse(readFileSync('../sim/tests/pcb/divider.ppcb')))
const empty = { ...divider, tracks: [] }
const move = (b, x, y) => ({ ...b, parts: b.parts.map((p) => (p.ref === 'R1' ? { ...p, x, y } : p)) })
const p = (x, y) => ({ x, y })
test('unrouted pads, hole and edge are checked without upgrading legacy projects', () => {
  for (const version of [1, 2, 3]) {
    const b = { ...empty, format: 'polden.pcb/' + version }
    if (version < 3) {
      delete b.tracks
      delete b.rules
    }
    if (version === 1) delete b.mechanics
    const before = JSON.stringify(checkBoard(b))
    assert.match(copperChange(b, move(b, 65, 60)), /пересечение/)
    assert.match(copperChange(b, move(b, 5.5, 20)), /край/)
    if (version > 1) assert.match(copperChange(b, move(b, 11.08, 6)), /Отверстие/)
    assert.equal(copperChange(b, move(b, 40, 40)), undefined)
    assert.equal(JSON.stringify(checkBoard(b)), before)
    assert.equal(routed(b).tracks.length, 0)
  }
})
test('compare identities and raw clearance rather than order, rounded text or number of errors', () => {
  const poor = move(empty, 65, 61)
  assert.equal(copperChange(poor, { ...poor, parts: [...poor.parts].reverse() }), undefined)
  assert.equal(copperChange(poor, move(empty, 65, 61.7)), undefined)
  assert.match(copperChange(poor, move(empty, 65, 60.9)), /пересечение/)
  const slight = move(empty, 65, 61.75)
  const worse = move(empty, 65, 61.7499)
  assert.deepEqual(inspectCopper(slight).errors, inspectCopper(worse).errors)
  assert.match(copperChange(slight, worse), /зазор/)
  assert.match(copperChange(move(empty, 5, 20), move(empty, 4, 20)), /край/)
  assert.equal(copperChange(move(empty, 4, 20), move(empty, 5, 20)), undefined)
})
test('segment identity, zero length, concave boundary and layer-specific copper', () => {
  const add = (b, layer, bends) => ({ ...b, tracks: [...b.tracks, { ...divider.tracks[0], layer, bends }] })
  const base = { ...divider, tracks: [divider.tracks[1]] }
  const run = [p(20, 35), p(95, 35), p(95, 10), p(54.92, 10)]
  assert.match(copperChange(base, add(base, 'F.Cu', run)), /пересечение/)
  assert.equal(copperChange(base, add(base, 'B.Cu', run)), undefined)
  for (const layer of ['F.Cu', 'B.Cu']) {
    const drill = add(empty, layer, [p(6, 38.73), p(6, 6), p(54.92, 6)])
    assert.match(copperChange(empty, drill), /Отверстие/)
    assert.equal(copperChange(drill, { ...drill, tracks: [...drill.tracks].reverse() }), undefined)
    assert.match(copperChange(drill, add(empty, layer, [...drill.tracks[0].bends, p(6, 6)])), /Отверстие/)
    assert.match(copperChange(empty, add(empty, layer, [p(20, 38.73)])), /нулевой/)
  }
  const b = {
    ...empty,
    format: 'polden.pcb/4',
    outline: [p(0, 0), p(30, 0), p(30, 32), p(38, 32), p(38, 0), p(115, 0), p(115, 80), p(0, 80)],
  }
  assert.match(copperChange(b, add(b, 'B.Cu', [p(20, 20)])), /край/)
  const old = add(base, 'F.Cu', run)
  assert.equal(copperChange(old, { ...old, tracks: [...old.tracks].reverse() }), undefined)
})
test('truncated DRC cannot certify a commit', () => {
  const dense = { ...empty, tracks: Array(2010).fill(divider.tracks[0]) }
  assert.throws(() => copperChange(empty, dense), /не завершена/)
})
for (const mode of ['45', '90', 'free'])
  test('short edges, coincident vertices, and simultaneous terminal motion ' + mode, () => {
    const path = [p(5, 5), p(5, 5.0001), p(10, 5.0001), p(10, 25)]
    for (const points of [
      moveHandle(path, 2, 'bend', path[1], mode),
      moveHandle(path, 1, 'segment', p(0, -8), mode),
    ]) {
      assert.deepEqual(points[0], path[0])
      assert.deepEqual(points.at(-1), path.at(-1))
      for (let i = 1; i < points.length; i++) {
        const x = Math.abs(points[i].x - points[i - 1].x),
          y = Math.abs(points[i].y - points[i - 1].y)
        assert.ok(Math.max(x, y) > 1e-6)
        assert.ok(mode === 'free' || Math.min(x, y) < 1e-6 || (mode === '45' && Math.abs(x - y) < 1e-6))
      }
    }
    assert.throws(() => withPath(divider.tracks[0], [p(1, 1), p(3, 3), p(1, 1)]), /совпали/)
    const parts = divider.parts.map((q) => ({ ...q, x: q.x + 3, y: q.y + 4 }))
    const next = resolveTracks(reconnect(divider, parts, mode))
    for (const [i, t] of next.tracks.entries()) {
      const src = resolveTracks(divider).tracks[i]
      for (const k of [0, -1]) {
        assert.equal(t.points.at(k).x, src.points.at(k).x + 3)
        assert.equal(t.points.at(k).y, src.points.at(k).y + 4)
      }
      assert.equal(t.width, src.width)
      assert.equal(t.layer, src.layer)
      assert.equal(t.net, src.net)
    }
  })
