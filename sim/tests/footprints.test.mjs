import { test } from 'node:test'
import assert from 'node:assert/strict'
import { footprints } from '../dist/footprints.js'
import { place, checkBoard } from '../dist/board.js'
import { transfer } from '../dist/pcb-transfer.js'
import { open } from '../dist/project.js'
import { readFile } from 'node:fs/promises'
const get = (name) => footprints.find((f) => f.name === name)
test('Contact centres have unique identifiers, coordinates and explicit numbering', () => {
  assert.equal(new Set(footprints.map((f) => f.name)).size, 400)
  for (const { pads } of footprints) {
    assert.deepEqual(
      pads.map((p) => p.pad),
      pads.map((_, i) => String(i + 1)),
    )
    assert.equal(new Set(pads.map((p) => [p.x, p.y].join(','))).size, pads.length)
  }
  assert.deepEqual(get('DIP-28_W7.62mm').pads[14], { pad: '15', x: 7.62, y: 33.02 })
  assert.deepEqual(get('DIP-28_W15.24mm').pads[27], { pad: '28', x: 15.24, y: 0 })
  assert.deepEqual(get('PinHeader_2x20_P2.54mm_Vertical').pads[38], { pad: '39', x: 0, y: 48.26 })
  assert.equal(get('TO-92').pads[1].y, -1.27)
})
test('Assign a logical symbol explicitly, preserve nets and reject partial mapping and wrong package', async () => {
  const b = transfer(await open(await readFile('dist/Examples/divider.psim')))
  const r = b.parts.find((c) => c.ref === 'R1')
  const before = structuredClone(r)
  const f = get('R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal')
  for (const m of [[1, 1], [0, 2], [1], [2, 3], undefined]) assert.throws(() => place(r, f, m))
  assert.deepEqual(r, before)
  place(r, f, [2, 1])
  const after = checkBoard(JSON.parse(JSON.stringify(b))).parts.find((c) => c.ref === 'R1')
  assert.deepEqual(
    after.pins.map((p) => p.net),
    before.pins.map((p) => p.net),
  )
  assert.deepEqual(
    after.pins.map((p) => p.pad),
    ['2', '1'],
  )
  assert.equal(after.layout[1].x, 5.08)
  const z = transfer(await open(await readFile('dist/Examples/z80-chips.psim')))
  const rom = z.parts.find((c) => c.ref === 'ROM1')
  const narrow = get('DIP-28_W7.62mm')
  rom.footprint = 'Package_DIP:DIP-28_W15.24mm'
  const saved = structuredClone(rom)
  assert.throws(() => place(rom, narrow))
  assert.throws(() =>
    place(
      rom,
      narrow,
      narrow.pads.map((p) => +p.pad),
    ),
  )
  assert.deepEqual(rom, saved)
  for (const item of z.parts)
    place(item, get('DIP-' + item.pins.length + '_W' + (item.pins.length === 16 ? 7.62 : 15.24) + 'mm'))
  assert.equal(checkBoard(z).parts.flatMap((p) => p.layout).length, 112)
})
