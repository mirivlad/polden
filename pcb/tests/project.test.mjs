import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, component, removeParts, network, properties } from '../dist/project.js'
import { footprints } from '../dist/footprints.js'
import { checkBoard } from '../dist/board.js'
const led = footprints.find((f) => f.name === 'LED_D5.0mm')
const pair = () =>
  component(component(blank(), led, 'D1', 'Красный', { x: 10, y: 15 }), led, 'D2', 'Зелёный', {
    x: 30,
    y: 15,
  })
test('Assign pins, split and compact, replace and remove without dangling nets', () => {
  const b = pair()
  const connected = network(b, 0, ['VCC'], new Set(['D1.pin1', 'D2.pin2']))
  assert.equal(connected.nets.length, 3)
  assert.equal(b.nets.length, 4)
  const replaced = component(
    connected,
    footprints.find((f) => f.name === 'LED_D3.0mm'),
    'D3',
    'Синий',
    { x: 10, y: 15 },
    'D1',
  )
  assert.equal(replaced.parts[0].pins[0].net, replaced.parts[1].pins[1].net)
  const split = network(replaced, 3, [], new Set(['D2.pin2']))
  assert.equal(split.nets.length, 4)
  assert.deepEqual(removeParts(split, new Set(['D3', 'D2'])), blank())
  assert.throws(() => component(b, footprints[0], 'U1', 'DIP', { x: 20, y: 10 }, 'D1'))
  assert.throws(() =>
    removeParts({ ...b, parts: [{ ...b.parts[0], locked: true }, b.parts[1]] }, new Set(['D1'])),
  )
})
test('Changes retain track identities and reject cross-net shorts', () => {
  const b = network(pair(), 0, ['VCC'], new Set(['D1.pin1', 'D2.pin2']))
  b.tracks.push({
    from: { ref: 'D1', pad: '1' },
    to: { ref: 'D2', pad: '2' },
    width: 0.4,
    layer: 'F.Cu',
    bends: [],
  })
  const next = properties(checkBoard(b), 'D2', 'D3', 'Диод', '')
  assert.equal(next.tracks[0].to.ref, 'D3')
  assert.throws(() => network(next, 3, ['VCC'], new Set(['D1.pin1'])))
  assert.equal(removeParts(next, new Set(['D3'])).tracks.length, 0)
})
