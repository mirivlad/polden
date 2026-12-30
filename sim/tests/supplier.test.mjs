import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bindCard, readCard, readRatings } from '../dist/import-parts.js'
import { stockParts } from '../dist/parts.js'

const part = stockParts.find((p) => p.marking === 'КТ315Г')
const csv = 'marking;КТ315Г\npin.1;E\npin.2;C\npin.3;B\nconditions;Измерено при 20 °C\npowerMw;100\nCustom;10'
test('numeric SPICE cards preserve the original pinout and report loss of parameters', () => {
  const card = readCard('* test\n.model grade NPN ( Is=10f\n+ bf=50 vaf=100 )')
  assert.deepEqual(card.skipped, ['vaf'])
  const params = bindCard(part, card, { c: 2, b: 3, e: 1 }).behavior.parameters
  assert(Math.abs(params.Is - 1e-14) < 1e-28)
  assert.equal(params.Bf, 50)
  assert.throws(() => bindCard(part, card, { c: 1, b: 3, e: 2 }))
  assert.throws(() => bindCard(part, card, { c: 2, b: 3 }))
  assert.throws(() => bindCard(part, readCard('.model P PNP(Is=10f BF=50)'), { c: 2, b: 3, e: 1 }))
  assert.equal(part.behavior.parameters.Bf, 200)
  for (const [kind, text, expected] of [
    ['pnp', 'PNP(Is=2p Bf=75)', { Is: 2e-12, Bf: 75 }],
    ['diode', 'D(Is=1e-12 N=1.5)', { Is: 1e-12, N: 1.5 }],
    ['nmos', 'NMOS(Kp=20m Vto=2.5)', { Kp: 0.02, Vto: 2.5 }],
    ['pmos', 'PMOS(Level=1 Kp=1m Vto=-2.5)', { Kp: 0.001, Vto: -2.5 }],
  ]) {
    const card = readCard('.model own ' + text)
    assert.equal(card.kind, kind)
    assert.deepEqual(card.parameters, expected)
  }
})
test('untrusted cards cannot run directives, duplicate keys or pass expressions', () => {
  for (const card of [
    '.include file',
    '.control',
    '.model a D(Is=1 N=1)\n.end',
    '.model a D(Is=1 N=2 N=1)',
    '.model a D(Is=1 N=1 unknown={expr})',
    '.model a D(Is=1 N=1)\n+ .control',
    '.model a NMOS(level=2 Kp=1m Vto=1)',
    '.model a D(Is=1)',
  ])
    assert.throws(() => readCard(card))
})
test('manufacturer ratings require marking, conditions and unique numbered contacts', () => {
  const data = readRatings(csv, part)
  assert.equal(data.data.powerMw, 100)
  assert.deepEqual(data.skipped, ['Custom'])
  for (const bad of [
    csv.replace('Г', 'Г1'),
    csv.replace('1;E', '1;C'),
    csv.replace('2;C', '1;C'),
    csv.replace('pin.2;C', ''),
    csv.replace('conditions', 'other'),
    csv.replace('100', '=SUM(B1)'),
    csv + '\npowerMw;101',
  ])
    assert.throws(() => readRatings(bad, part))
})
