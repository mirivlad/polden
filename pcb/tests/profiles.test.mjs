import test from 'node:test'
import assert from 'node:assert/strict'
import { footprints } from '../dist/footprints.js'
import { graphics, align, bounds } from '../dist/profiles.js'
import { assign } from '../dist/board.js'
const samples = [
  ['R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', 6.3, 2.5],
  ['D_DO-41_SOD81_P10.16mm_Horizontal', 5.2, 2.7],
  ['CP_Radial_D5.0mm_P2.50mm', 5, 5],
  ['LED_D5.0mm', 5.4, 5.8],
  ['DIP-8_W7.62mm', 6.35, 10.16],
  ['PinHeader_1x02_P2.54mm_Vertical', 2.54, 5.08],
  ['TO-92', 4.96, 4.234],
  ['TO-220-3_Vertical', 10, 4.4],
]
for (const [name, w, h] of samples)
  test(name, () => {
    const f = footprints.find((v) => v.name === name)
    const item = { pins: f.pads.map(({ pad }) => ({ pad })) }
    assign(item, f)
    for (let i = 0; i < 4; i++) {
      const b = bounds(item)
      assert.equal(graphics(item).turn, i)
      assert.ok(Math.abs(b.right - b.left - (i % 2 ? h : w)) < 0.025)
      assert.ok(Math.abs(b.bottom - b.top - (i % 2 ? w : h)) < 0.025)
      item.layout = item.layout.map(({ pad, x, y }) => ({ pad, x: -y, y: x }))
    }
    item.layout[0].x += 0.1
    assert.equal(graphics(item), undefined)
  })
test('arrangement respects locked parts and does not mutate input', () => {
  const parts = [10, 20, 50].map((x, i) => ({ x, y: 2 * i, ref: 'R' + i }))
  const ids = new Set(parts.map((p) => p.ref))
  assert.deepEqual(
    align(parts, ids, 'space-x').map((p) => p.x),
    [10, 30, 50],
  )
  assert.deepEqual(
    align(parts, ids, 'center-y').map((p) => p.y),
    [2, 2, 2],
  )
  assert.equal(parts[1].x, 20)
  parts[0].locked = true
  assert.throws(() => align(parts, ids, 'left'))
})
