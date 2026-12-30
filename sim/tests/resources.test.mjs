import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { check, open, serialize } from '../dist/project.js'
import { compile, example } from '../dist/circuit.js'
import { duplicate, remove } from '../dist/editor.js'

function resource(type, bytes) {
  return {
    id: type,
    type,
    name: type === 'model' ? 'diode.json' : 'memory.bin',
    version: '1',
    source: 'Test',
    license: 'CC0',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    data: bytes.toString('base64'),
  }
}
const image = resource('image', Buffer.from([255, 0, 3, 5, 0]))
const model = resource('model', Buffer.from('{"type":"D","Is":1e-12,"N":1.5}'))
const read = (p) => open(Buffer.from(JSON.stringify(p)))
function diode() {
  const p = example(false)
  const c = p.components[2]
  Object.assign(c, { model: 'D', params: {}, modelResource: model.id })
  p.wires[3].a = c.id + '.k'
  p.resources.push({ ...model }, { ...image })
  return p
}

test('migrate the four released v1 projects without losing an object, probe or setting', async () => {
  for (const name of ['divider', 'rc', 'logic', 'mixed']) {
    const bytes = await readFile('tests/v1/' + name + '.psim')
    const p = await open(bytes)
    assert.equal(serialize(p), bytes.toString())
    p.resources.push(model, image)
    const saved = serialize(p)
    assert.deepEqual(JSON.parse(saved), { ...JSON.parse(bytes), schemaVersion: 2, resources: [model, image] })
    assert.deepEqual(await open(Buffer.from(saved)), p)
  }
})
test('real model parameters reach SPICE, references survive duplication and deletion', async () => {
  const p = await read(diode())
  assert.match(compile(p).deck, /\.model local3 D\(Is=1e-12 N=1.5\)/)
  const copies = duplicate(p, new Set(['R2']))
  remove(p, new Set(['R2']))
  assert.equal(check(p).components.find((c) => copies.has(c.id)).modelResource, model.id)
  assert.equal(p.resources.length, 2)
  const q = diode()
  q.components[2].model = 'Q'
  q.resources[0] = resource('model', Buffer.from('{"type":"NPN","Is":1e-15,"Bf":220}'))
  q.wires[1].b = 'R2.c'
  q.probes[0].at = 'R2.c'
  q.wires[3].a = 'R2.e'
  q.wires.push({ id: 'W5', a: 'R2.b', b: 'V1.p', bends: [] })
  assert.match(compile(await read(q)).deck, /NPN\(Is=1e-15 Bf=220\)/)
})
test('reject missing, mismatched and corrupt resources before use', async () => {
  const p = diode()
  await assert.rejects(read({ ...p, resources: [image] }), /R2.*model/)
  await assert.rejects(read({ ...p, resources: [model, model] }), { code: 'duplicate' })
  await assert.rejects(read({ ...p, schemaVersion: 1 }), { code: 'format' })
  await assert.rejects(read({ ...p, schemaVersion: 999 }), { code: 'version' })
  for (const patch of [
    { name: '../x.bin' },
    { name: 'https://example.org/a.bin' },
    { name: 'x.wasm' },
    { data: 'aGVsbG8=' },
    { data: '!!!!!' },
    { size: 1 },
    { sha256: 'f'.repeat(64) },
    { url: 'file:///tmp/x' },
  ])
    await assert.rejects(read({ ...p, resources: [model, { ...image, ...patch }] }))
  for (const invalid of [
    '{"type":"NPN","Is":1e-12,"Bf":40}',
    '{"type":"D","Is":1,"N":2,"command":"run"}',
    '{"type":"D","Is":1,"N":"2\\n.control"}',
    '.include bad',
    '{"type":"D","N":1,"Is":-1}',
  ])
    await assert.rejects(read({ ...p, resources: [resource('model', Buffer.from(invalid))] }))
  await assert.rejects(read({ ...p, resources: [{ ...model, data: undefined }] }), /R2.*diode.json/)
  p.components[2].modelResource = image.id
  await assert.rejects(read(p), /R2/)
})
test('resource limits apply to single files and totals before decoding', async () => {
  const p = example()
  const full = resource('image', Buffer.alloc(1024 * 1024, 17))
  p.resources.push(full)
  assert.deepEqual((await read(p)).resources[0], full)
  p.resources.push({ ...image, id: 'image2' })
  await assert.rejects(read(p), { code: 'size' })
  await assert.rejects(read({ ...p, resources: [{ ...model, size: 4097 }] }), /размер/)
})
test('large inspection sheets use v9 only above the historical label limit', async () => {
  const p = example()
  p.labels = Array.from({ length: 4096 }, (_, i) => ({ id: 'L' + i, text: 'N' + i, x: 0, y: i }))
  const large = serialize(p)
  assert.equal(JSON.parse(large).schemaVersion, 9)
  assert.equal(serialize(await open(Buffer.from(large))), large)
  await assert.rejects(read({ ...p, schemaVersion: 8 }), { code: 'format' })
  p.labels.push({ id: 'Last', text: 'Extra', x: 0, y: 0 })
  await assert.rejects(read(p), { code: 'format' })
  p.labels.length = 201
  assert.equal(JSON.parse(serialize(p)).schemaVersion, 9)
  p.labels.pop()
  assert(JSON.parse(serialize(p)).schemaVersion < 9)
})
