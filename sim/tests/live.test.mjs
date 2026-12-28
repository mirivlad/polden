import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { check, open, serialize } from '../dist/project.js'
import { remove } from '../dist/editor.js'
import { alterations, compile, example } from '../dist/circuit.js'

test('validate action order, boundary, range, control and format', async () => {
  const p = await open(await readFile('dist/Examples/counter.psim'))
  assert.deepEqual(check(JSON.parse(serialize(p))), p)
  const [a, b] = p.recording.actions
  for (const actions of [
    [a, a],
    [b, a],
    [{ ...a, time: b.time }],
    [{ ...a, value: 2 }],
    [{ ...a, id: 'FF1' }],
  ])
    assert.throws(() => check({ ...p, recording: { ...p.recording, actions } }), { code: 'recording' })
  assert.throws(() => check({ ...p, schemaVersion: 4 }))
  const { recording, ...withoutLog } = p
  assert.throws(() => check({ ...withoutLog, schemaVersion: 4 }), { code: 'version' })
  assert.deepEqual(alterations(p, a, a.tick, a.time), ['alter vlogic1=5'])
  assert.throws(() => alterations(p, a, b.tick, a.time))
  assert.throws(() => alterations(p, { ...a, value: '1\nquit' }, a.tick, a.time))
  remove(p, new Set(['BTN1']))
  assert.equal(p.recording, undefined)
})
test('potentiometer and sensor use real resistors and voltage sources', async () => {
  const p = await open(await readFile('dist/Examples/sensor.psim'))
  const deck = compile(p).deck
  assert.match(deck, /Rtop2 .+ 2000\nRbottom2 .+ 8000/)
  const [a, , s] = p.recording.actions
  assert.deepEqual(alterations(p, a, a.tick, a.time), ['alter rtop2=8000', 'alter rbottom2=2000'])
  assert.deepEqual(alterations(p, s, s.tick, s.time), ['alter v1=1'])
  assert.throws(() => alterations(p, { ...s, value: -1 }, s.tick, s.time))
  for (const [index, key, value] of [
    [1, 'position', 110],
    [1, 'value', 0],
    [0, 'low', 6],
    [0, 'value', 100],
  ]) {
    const copy = structuredClone(p)
    copy.components[index].params[key] = value
    assert.throws(() => check(copy), { code: 'parameter' })
  }
  const divider = example(false)
  const part = divider.components[1]
  part.model = 'S'
  part.params = { closed: 1 }
  assert.deepEqual(alterations(divider, { ...a, id: part.id, value: 0 }, a.tick, a.time), [
    'alter r2=1000000000000',
  ])
  assert.equal(JSON.parse(serialize(divider)).schemaVersion, 1)
  divider.recording = { duration: p.recording.duration, actions: [{ ...a, id: part.id, value: 0 }] }
  assert.equal(JSON.parse(serialize(divider)).schemaVersion, 5)
})
