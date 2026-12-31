import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  createDevice,
  append,
  documents,
  restore,
  merge,
  readDevice,
  contents,
} from '../dist/platform/device.js'
import { housingModel } from '../dist/mechanical.js'
import { checkBoard } from '../dist/board.js'

const file = (name, body) => new File([body], name)
const reopen = (archive) => readDevice(file('device.polden', JSON.stringify(archive)))

test('Device archive preserves native documents, firmware bytes, sources and stable IDs', async () => {
  const board = await readFile('tests/pcb/divider.ppcb')
  const body = JSON.stringify(housingModel(checkBoard(JSON.parse(board))))
  const inputs = [
    file('divider.psim', await readFile('tests/v1/divider.psim')),
    file('board.ppcb', board),
    file('case.fshape', body),
    file(
      'monitor.bin',
      new Uint8Array(98765).map((_, i) => i & 255),
    ),
  ]
  let device = createDevice('Проверка')
  for (const input of inputs) {
    const source = device.revisions.at(-1)
    device = await append(device, input, 'Инженер', undefined, source ? [source.id] : [])
  }
  const copy = await reopen(device)
  assert.deepEqual(copy, device)
  for (const [i, input] of inputs.entries()) {
    assert.deepEqual(contents(copy.revisions[i]), new Uint8Array(await input.arrayBuffer()))
  }
  assert.equal(documents(copy).size, 4)
  assert.equal(copy.revisions[2].sources[0], copy.revisions[1].id)
})

test('Parallel edits stay independent, merge is idempotent and restoration appends', async () => {
  const initial = await append(createDevice('Радио'), file('a.bin', 'first'), 'A')
  const { document, id } = initial.revisions[0]
  const left = await append(initial, file('left.bin', 'one'), 'A', document)
  const right = await append(initial, file('right.bin', 'two'), 'B', document)
  const both = merge(left, await reopen(right))
  assert.deepEqual(merge(both, right), both)
  assert.equal(documents(both).get(document).tips.size, 2)
  const resolved = await reopen(await restore(both, id, 'Третий'))
  assert.equal(resolved.revisions.length, 4)
  assert.equal(resolved.revisions[3].data, initial.revisions[0].data)
  assert.equal(resolved.revisions[3].parents.length, 2)
  assert.equal(documents(resolved).get(document).tips.size, 1)
  assert.throws(() => merge(initial, createDevice('Радио')))
  const altered = structuredClone(initial)
  altered.revisions[0].author = 'X'
  assert.throws(() => merge(initial, altered))
})

test('Invalid names, checksums, source references, parents and formats fail before use', async () => {
  const device = await append(createDevice('Тест'), file('fw.rom', 'ok'), 'Автор')
  for (const name of ['../test.bin', 'fake.fshape', 'fake.psim', 'fake.ppcb', 'fake.js'])
    await assert.rejects(append(device, file(name, '{}'), 'A'))
  await assert.rejects(append(device, file('a.bin', 'data'), 'A', device.revisions[0].document))
  for (const change of [
    { data: 'QQ==' },
    { format: 'bin' },
    { sources: [device.revisions[0].id] },
    { parents: [crypto.randomUUID()] },
    { name: '../fw.rom' },
  ]) {
    const broken = structuredClone(device)
    Object.assign(broken.revisions[0], change)
    await assert.rejects(reopen(broken))
  }
})
