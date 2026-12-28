import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, check, serialize } from '../dist/project.js'
import { connect, split, translate, reroute, remove } from '../dist/editor.js'
import { networks } from '../dist/circuit.js'
import { pathOf, endpoints, moveCorner, moveSegment, deleteCorner } from '../dist/routes.js'

const part = (id, model, x, y) => ({ id, model, x, y, turn: 0, params: model === 'R' ? { value: 1000 } : {} })
function verify(p) {
  const pins = endpoints(p)
  for (const w of p.wires) {
    const path = [pins.get(w.a), ...w.bends, pins.get(w.b)]
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i]
      assert(a.x === b.x || a.y === b.y)
      assert(!(b.x % 20 || b.y % 20))
    }
  }
}
test('crossing, explicit branch, named rails and removal preserve terminal identities', () => {
  const p = blank()
  p.junctions = [
    ['J1', -200, 0],
    ['J2', 200, 0],
    ['J3', 0, -200],
    ['J4', 0, 200],
  ].map(([id, x, y]) => ({ id, x, y }))
  p.wires = [
    { id: 'W1', a: 'J1', b: 'J2', bends: [] },
    { id: 'W2', a: 'J3', b: 'J4', bends: [] },
  ]
  const separate = () => {
    const nets = networks(p)
    assert.notEqual(nets.get('J1'), nets.get('J3'))
  }
  separate()
  const junction = split(p, 'W1', { x: 0, y: 0 })
  separate()
  connect(p, junction, 'J3')
  assert.equal(networks(p).get('J1'), networks(p).get('J3'))
  remove(p, new Set(['W4']))
  separate()
  p.labels = [
    { id: 'N1', at: 'J1', text: 'DATA', x: -200, y: 0 },
    { id: 'N2', at: 'J3', text: 'DATA', x: 0, y: -200 },
  ]
  const loaded = check(JSON.parse(serialize(p)))
  assert.equal(networks(loaded).get('J1'), networks(loaded).get('J3'))
  remove(p, new Set(['N1']))
  separate()
  p.components.push(part('PWR1', 'PWR', -300, 0), part('PWR2', 'PWR', 300, 0), part('G1', 'G', 300, 100))
  const nets = networks(check(p))
  assert.equal(nets.get('PWR1.p'), nets.get('PWR2.p'))
  assert.notEqual(nets.get('G1.g'), nets.get('PWR2.p'))
  assert.throws(() => check({ ...p, labels: [{ id: 'N3', at: 'J1', text: '<bad>', x: 0, y: 0 }] }))
})
test('routing avoids the middle component, keeps manual anchors and supports legacy diagonals', () => {
  const p = blank()
  p.components = [part('R1', 'R', -200, 0), part('R2', 'R', 200, 0), part('R3', 'R', 0, 0)]
  connect(p, 'R1.b', 'R2.a')
  verify(p)
  const w = p.wires[0]
  assert.equal(w.bends.length, 2)
  assert(Math.abs(w.bends[0].y) > 23)
  const nets = networks(p)
  w.bends = moveSegment(pathOf(w, endpoints(p)), 1, { x: 0, y: -100 })
  w.manual = true
  verify(p)
  const manual = serialize(p)
  translate(p, new Set(['R3']), 20, 40)
  assert.deepEqual(p.wires, JSON.parse(manual).wires)
  w.bends = moveCorner(pathOf(w, endpoints(p)), 1, { x: -120, y: -120 })
  verify(p)
  w.bends = deleteCorner(pathOf(w, endpoints(p)), 1)
  verify(p)
  translate(p, new Set(['R1']), 40, 60)
  p.components[0].turn = 1
  reroute(p, new Set(['R1']))
  verify(p)
  assert.deepEqual(networks(p), nets)
  const old = JSON.parse(serialize(p))
  old.schemaVersion = 1
  delete old.resources
  delete old.wires[0].manual
  old.wires[0].bends = []
  const loaded = check(old)
  assert.deepEqual(networks(loaded), nets)
  assert.equal(pathOf(loaded.wires[0], endpoints(loaded)).length, 3)
})
