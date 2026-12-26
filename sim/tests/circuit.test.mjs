import { test } from 'node:test'
import assert from 'node:assert/strict'
import { example, compile, networks } from '../dist/circuit.js'
import { split, translate } from '../dist/editor.js'
test('topology independent of positions', () => {
  const p = example()
  const graph = networks(p)
  translate(p, new Set(['C1']), -320, 0)
  assert.deepEqual(networks(p), graph)
  assert.notEqual(graph.get('C1.a'), graph.get('V1.p'))
  const j = split(p, 'W1', { x: -80, y: -100 })
  assert.equal(networks(p).get(j), networks(p).get('V1.p'))
})
test('input errors precede ngspice', () => {
  let p = example()
  p.wires.pop()
  assert.throws(() => compile(p), { code: 'unwired', target: 'C1' })
  p = example()
  p.components.pop()
  assert.throws(() => compile(p), { code: 'ground' })
  p = example()
  p.experiments[0].step = 1e-12
  assert.throws(() => compile(p), { code: 'mode' })
})
test('pulse budget is independent of requested time step', () => {
  const p = example()
  p.components[0].model = 'Vpulse'
  p.components[0].params = { value: 5, frequency: 1e8, edge: 1e-10, duty: 50, offset: 0 }
  assert.throws(() => compile(p), { code: 'limit' })
})
