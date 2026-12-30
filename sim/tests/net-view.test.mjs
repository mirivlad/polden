import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { open, serialize } from '../dist/project.js'
import { terminals, wireNamedNet } from '../dist/editor.js'
import { namedTraces, netLayer } from '../dist/net-view.js'
import { networks } from '../dist/circuit.js'

test('named connection display does not modify the project or connect crossing nets', async () => {
  const p = await open(await readFile('dist/Examples/z80-chips.psim'))
  const original = serialize(p)
  const pins = new Map(terminals(p).map((pt) => [pt.key, pt]))
  const routes = namedTraces(p, pins)
  for (const t of routes) {
    assert.match(t.path, /^[MHV\d. -]+$/)
    for (const key of t.pins) {
      const { x, y } = pins.get(key)
      assert(t.path.includes('M' + x + ' ' + y))
    }
  }
  assert.equal(serialize(p), original)
  const focus = netLayer(routes, (key) => key === 'CPU1.a0')
  assert.equal((focus.match(/class="net-focus"/g) || []).length, 1)
  const before = networks(p)
  wireNamedNet(p, 'NET1')
  const after = networks(await open(Buffer.from(serialize(p))))
  for (const a of pins.keys())
    for (const b of pins.keys()) assert.equal(before.get(a) === before.get(b), after.get(a) === after.get(b))
})
