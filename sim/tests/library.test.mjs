import { test } from 'node:test'
import assert from 'node:assert/strict'
import { open, serialize, check, pinPositions } from '../dist/project.js'
import { compile, example } from '../dist/circuit.js'
import { duplicate, remove } from '../dist/editor.js'
import { parseSpice } from '../dist/spice.js'
import { makeModel, readModel, spiceText } from '../dist/resources.js'

const divider = '.subckt div input out common\nR1 input out 1k\nR2 out common 1k\n.ends div'
const from = (s) => makeModel('part', '1', 'test', 'CC0', parseSpice(s))
test('restricted SPICE import and re-export preserve order, values and topology', async () => {
  for (const card of [
    divider,
    '.subckt rc 1 2\nR1 1 mid 2.2Meg\nC1 2 mid 3.3n\n.ends',
    '.model D1 D(IS=1e-14 N=1)',
    '.model Q1 NPN ( BF = 170, IS = 1.8e-14 )',
  ]) {
    const r = await from(card)
    assert.deepEqual(readModel(await from(spiceText(r))), readModel(r))
  }
})
test('reject directives, recursion, invalid ports and detached devices', async () => {
  for (const s of [
    divider + '\n.control',
    divider.replaceAll('common', 'gnd'),
    divider.replace('out common 1k', 'out common {1+2}'),
    divider.replace('R2', 'X2'),
    divider.replace('R1 input out 1k', 'X1 input out common div'),
    divider.replace('input out common', 'out out common'),
    divider.replace('out common 1k', 'out other 1k'),
    divider.replace('R2', 'r1'),
    divider.replace('.ends div', '.ends xyz'),
    divider.replace('.ends div', 'R3 a b 10\nR4 a b 10\n.ends div'),
    '.include xxx',
    '.model t npn(is=1e-12 bf=200 vaf=20)',
    '.model t d(is=1 n=2 n=4)',
    '.model t npn(is=1e-12 bf=2)\n.shell ls',
    '.subckt a 1 p1\nR1 1 p1 100\n.ends',
  ]) {
    await assert.rejects(async () => from(s), s)
  }
})
test('block references survive rotation, duplicate, delete, save and reopen', async () => {
  const r = await from(divider),
    p = example(false)
  p.resources.push(r)
  p.components.push({
    id: 'X1',
    model: 'X',
    modelResource: r.id,
    x: 0,
    y: 0,
    turn: 0,
    params: { R1: 1000, R2: 2000 },
  })
  const c = p.components.at(-1)
  const before = pinPositions(c, p)
  c.turn = 1
  assert.deepEqual(
    pinPositions(c, p).map((x) => x.key),
    before.map((x) => x.key),
  )
  assert.equal(serialize(p).includes('"schemaVersion":3'), true)
  const ids = duplicate(p, new Set(['X1']))
  assert.deepEqual([...ids], ['X2'])
  remove(p, new Set(['X1']))
  const copy = await open(Buffer.from(serialize(p)))
  assert.deepEqual(copy, p)
  assert.throws(() => check({ ...p, schemaVersion: 2 }), /v3/)
  delete copy.components.at(-1).params.R1
  assert.throws(() => check(copy), /номиналы/)
  p.wires.push(
    ...['input', 'out', 'common'].map((pin, i) => ({
      id: 'T' + i,
      a: 'X2.' + pin,
      b: ['V1.p', 'R1.b', 'G1.g'][i],
      bends: [],
    })),
  )
  assert.match(compile(p).deck, /\.subckt block5 p1 p2 p3\nR1 p1 p2 1000\nR2 p2 p3 2000/)
  for (let i = 0; i < 249; i++) p.components.push({ ...c, id: 'Y' + i })
  assert.throws(() => check(p), { code: 'size' })
})
