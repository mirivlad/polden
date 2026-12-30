import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importSymbol, readSymbols } from '../dist/import-parts.js'
import { blank, open, serialize } from '../dist/project.js'
import { offsets, binding } from '../dist/parts.js'
import { symbols, footprint } from './kicad-fixture.mjs'

const load = (text = symbols, mod = footprint) =>
  importSymbol(readSymbols(text), 'Second', 'own.kicad_sym', 'CC0', mod)

test('KiCad inherits sections, verifies pads and transfers an inert part without the original library', async () => {
  const { part, skipped, lineage } = load()
  assert.deepEqual(lineage, ['Second', 'Dual'])
  assert(skipped.includes('Extra'))
  assert.equal(part.manufacturer, 'Example')
  assert.equal(part.package.footprint, 'Local:Case')
  assert.equal(part.package.model3d, 'local/three.step')
  assert.equal(part.behavior.kind, 'reference')
  assert.deepEqual(
    part.sections.map((s) => s.pins.map((p) => p.number)),
    [[3], [1], [2]],
  )
  assert.deepEqual(
    part.package.pins.map((p) => p.pad),
    ['3', '1', '2'],
  )
  const p = blank()
  p.components.push({
    id: 'U1',
    model: binding.reference,
    part,
    offsets: offsets(part),
    x: 0,
    y: 0,
    turn: 0,
    params: {},
  })
  const copy = await open(new TextEncoder().encode(serialize(p)))
  assert.deepEqual(copy.components[0].part, part)
})

test('KiCad rejects ambiguous pad, symbol, section and inheritance without guessing', () => {
  for (const bad of [
    footprint.replace('"Case"', '"Other"'),
    footprint.replace('"3"', '"2"'),
    footprint.replace('"3"', '"4"'),
    footprint.replace('(pad "2" thru_hole circle)', ''),
    footprint.replace('"1"', '"A1"'),
    footprint.replace('(model', '(model "other.step")(model'),
  ])
    assert.throws(() => load(symbols, bad))
  for (const bad of [
    symbols.replace('number "3"', 'number "2"'),
    symbols.replace('Dual_2_1', 'Mismatch_2_1'),
    symbols.replace('extends "Dual"', 'extends "Second"'),
    symbols.replace('extends "Dual"', 'extends "Missing"'),
    symbols.replace('(extends', '(pin)(extends'),
    symbols.replace('pin output', 'pin unknown'),
    symbols.replace('symbol "Second"', 'symbol "Dual"'),
    '('.repeat(80),
    symbols + '()',
    symbols.slice(0, -3),
  ])
    assert.throws(() => load(bad))
  assert.throws(() => load(symbols.repeat(20000)), /МиБ/)
})
