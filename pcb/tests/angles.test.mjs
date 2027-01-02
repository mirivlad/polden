import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { route, simplify, convert, moveHandle, reconnect, withPath } from '../dist/angles.js'
import { checkBoard } from '../dist/board.js'
import { resolveTracks, previewCopper } from '../dist/copper.js'
const p = (x, y) => ({ x, y })
const board = checkBoard(JSON.parse(readFileSync('../sim/tests/pcb/divider.ppcb')))
function valid(points, mode) {
  for (let i = 1; i < points.length; i++) {
    const dx = Math.abs(points[i].x - points[i - 1].x),
      dy = Math.abs(points[i].y - points[i - 1].y)
    assert.ok(Math.max(dx, dy) > 1e-7)
    assert.ok(
      mode === 'free' || Math.min(dx, dy) < 1e-7 || (mode === '45' && Math.abs(dx - dy) < 1e-7),
      JSON.stringify(points),
    )
  }
}
for (const mode of ['45', '90', 'free']) {
  test('octants, off-grid terminals and both elbows ' + mode, () => {
    for (const x of [-7, -2, 0, 2, 7])
      for (const y of [-7, -2, 0, 2, 7]) {
        const a = p(1.27, 5.08),
          b = p(a.x + x, a.y + y)
        for (const flip of [true, false]) {
          const path = route(a, b, mode, flip)
          valid(path, mode)
          assert.deepEqual(path[0], a)
          assert.ok(Math.hypot(path.at(-1).x - b.x, path.at(-1).y - b.y) < 1e-8)
          if (mode === 'free') assert.equal(path.length, x || y ? 2 : 1)
          if (x && y && Math.abs(x) !== Math.abs(y) && mode !== 'free')
            assert.notDeepEqual(path, route(a, b, mode, !flip))
        }
      }
  })
  test('drag bend, slide terminal and diagonal segments ' + mode, () => {
    const path = convert([p(0, 0), p(10, 0), p(14, 4), p(14, 22), p(19, 22)], mode)
    for (let i = 0; i < path.length - 1; i++) {
      for (const kind of i ? ['segment', 'bend'] : ['segment']) {
        const next = moveHandle(path, i, kind, p(2, 3), mode)
        assert.deepEqual(next[0], path[0])
        assert.deepEqual(next.at(-1), path.at(-1))
        valid(next, mode)
      }
    }
  })
  test('translated and rotated pads, preserving net, layer, width and distant bends ' + mode, () => {
    for (const ids of [[1], [1, 2]]) {
      const parts = structuredClone(board.parts)
      for (const i of ids) {
        parts[i].x += 2
        parts[i].y -= 3
        parts[i].layout = parts[i].layout.map(({ pad, x, y }) => ({ pad, x: -y, y: x }))
      }
      const saved = checkBoard(JSON.parse(JSON.stringify(reconnect(board, parts, mode))))
      const { tracks } = resolveTracks(saved)
      for (const [i, t] of tracks.entries()) {
        assert.deepEqual({ ...saved.tracks[i], bends: board.tracks[i].bends }, board.tracks[i])
        assert.equal(t.net, resolveTracks(board).tracks[i].net)
        if (i !== 2 || ids.length === 2) valid(t.points, mode)
        else assert.deepEqual(t.bends, board.tracks[2].bends)
      }
    }
  })
}
test('legacy slope stays local, normalisation, limits', () => {
  const path = [p(0, 0), p(0, 0), p(1, 1), p(2, 2), p(5, 2)]
  assert.deepEqual(simplify(path), [p(0, 0), p(2, 2), p(5, 2)])
  const trace = [p(0, 0), p(7, 3), p(10, 4), p(18, 9), p(26, 11)]
  assert.deepEqual(moveHandle(trace, 3, 'bend', p(17, 8), '90').slice(0, 3), trace.slice(0, 3))
  assert.throws(
    () =>
      withPath(
        board.tracks[0],
        Array.from({ length: 131 }, (_, i) => p(i, 1)),
      ),
    /128/,
  )
  assert.throws(() => withPath(board.tracks[0], [p(1, 1)]), /совпали/)
})
test('local rules include other copper, edge and drill', () => {
  const test = previewCopper(board, 0, 1)
  assert.match(test([p(10, 10), p(0, 0)], 0.4, 'F.Cu'), /край/i)
  assert.match(test([p(75, 34), p(90, 34)], 0.4, 'F.Cu'), /пересечение/)
  assert.match(test([p(84.45, 34), p(84.45, 39)], 0.4, 'F.Cu'), /зазор/)
  assert.equal(test([p(75, 34), p(90, 34)], 0.4, 'B.Cu'), undefined)
  const hole = board.mechanics.holes[0]
  assert.match(test([p(hole.x - 2, hole.y), hole], 0.4, 'F.Cu'), /Отверстие/)
})

test('remove short reversals next to off-grid pads', () =>
  assert.deepEqual(simplify([p(55, 13), p(80, 13), p(79.92, 13), p(79.92, 25)]), [
    p(55, 13),
    p(79.92, 13),
    p(79.92, 25),
  ]))
