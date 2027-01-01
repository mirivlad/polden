import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { checkBoard } from '../dist/board.js'
import { inspectCopper } from '../dist/copper.js'
import { housingModel } from '../dist/mechanical.js'
import { exportBoard, readRouting } from '../dist/kicad.js'
const source = JSON.parse(await readFile('../sim/tests/pcb/divider.ppcb'))
const polygon = (x, y) => [
  { x: 0, y: 0 },
  { x, y: 0 },
  { x, y },
  { x: 115, y },
  { x: 115, y: 80 },
  { x: 0, y: 80 },
]
const b = checkBoard({ ...source, format: 'polden.pcb/4', outline: polygon(100, 10) })
test('Concave outline supports KiCad and CAD including the mounting hole', async () => {
  const back = readRouting(b, exportBoard(b))
  assert.deepEqual(back.outline, b.outline)
  assert.deepEqual(back.tracks, b.tracks)
  const cad = housingModel(b)
  const region = cad.features[1].params.regions[0]
  assert.ok(Math.abs(region.area - (115 * 80 - 15 * 10 - Math.PI * 1.6 ** 2)) < 1e-6)
  assert.equal(region.edges, 7)
  if (process.env.PCB_MODEL) await writeFile(process.env.PCB_MODEL, JSON.stringify(cad))
})
test('Outline rejects self-intersection, drills outside and copper crossing a cutout', () => {
  assert.throws(
    () => checkBoard({ ...b, outline: [b.outline[0], b.outline[4], b.outline[1], b.outline[5]] }),
    /Самопересечение/,
  )
  assert.throws(() => checkBoard({ ...b, outline: polygon(3, 10) }), /Отверстие/)
  const notch = [
    { x: 0, y: 0 },
    { x: 35, y: 0 },
    { x: 35, y: 25 },
    { x: 40, y: 25 },
    { x: 40, y: 0 },
    { x: 115, y: 0 },
    { x: 115, y: 80 },
    { x: 0, y: 80 },
  ]
  const flags = []
  const report = inspectCopper(checkBoard({ ...b, outline: notch }), (edge) => flags.push(edge))
  assert.match(report.errors.join(), /Дорожка 1 · край/)
  assert.ok(flags.length)
})
