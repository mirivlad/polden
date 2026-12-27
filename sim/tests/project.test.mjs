import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build, blank, check, open, serialize, pinPositions } from '../dist/project.js'
const read = (text) => open(new TextEncoder().encode(text))
const part = { id: 'R1', model: 'R', x: 0, y: 0, turn: 0, params: { value: 1000 } }
test('stable terminals and immutable input', async () => {
  const p = blank('Генератор №1')
  p.components.push(part)
  p.junctions.push({ id: 'J1', x: 50, y: 0 })
  p.wires.push({ id: 'W1', a: 'R1.b', b: 'J1', bends: [] })
  p.probes.push({ id: 'A', at: 'J1', reference: null, quantity: 'V' })
  const old = serialize(p),
    copy = await read(old)
  assert.deepEqual(copy, p)
  copy.components[0].turn = 1
  assert.equal(pinPositions(copy.components[0])[1].key, copy.wires[0].a)
  assert.equal(serialize(p), old)
  assert.equal((await read(serialize(copy))).models.sha256, build.sha256)
})
test('reject corrupt data, unknown versions and untrusted commands', async () => {
  for (const bad of ['{', 'null', '{"schemaVersion":2}', JSON.stringify({ ...blank(), control: 'run' })])
    await assert.rejects(read(bad))
  await assert.rejects(open(new ArrayBuffer(2097153)), { code: 'size' })
  await assert.rejects(open(new Uint8Array([0xff])), { code: 'json' })
  for (const c of [
    { ...part, model: 'constructor' },
    { ...part, id: 'a\n.control' },
    { ...part, params: { value: Infinity } },
    { ...part, params: { value: 0 } },
    { ...part, params: { value: 1, bad: 2 } },
  ])
    assert.throws(() => check({ ...blank(), components: [c] }))
  assert.throws(() => check({ ...blank(), components: [part, part] }), { code: 'duplicate' })
  assert.throws(() => check({ ...blank(), wires: [{ id: 'W1', a: 'R1.bad', b: 'x', bends: [] }] }), {
    code: 'terminal',
  })
})
test('a saved file with old fingerprints remains unchanged until migration', async () => {
  const p = blank()
  p.models.sha256 = 'f'.repeat(64)
  const old = serialize(p)
  assert.equal(serialize(await read(old)), old)
})
