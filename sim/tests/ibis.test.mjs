import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readIbis } from '../dist/import-parts.js'
import { erc } from '../dist/circuit.js'
import { open, serialize } from '../dist/project.js'
import { readFile } from 'node:fs/promises'
import { sample } from './ibis-fixture.mjs'

const project = await open(await readFile('Examples/xor.psim'))
const part = project.components.find((c) => c.id === 'DD1').part
test('IBIS input thresholds affect ERC after transfer, output slew is separate from gate delay', async () => {
  const { data, lines, skipped } = readIbis(sample, part)
  assert.equal(lines.length, 14)
  assert.equal(data.lowInV, 0.7)
  assert.equal(data.highInV, 3)
  assert.match(data.conditions, /2.4 В \/ 2 нс/)
  assert.match(data.conditions, /2.3 В \/ 1.5 нс при 100 Ом/)
  assert(skipped.includes('крайние значения Ramp'))
  const p = structuredClone(project)
  const chip = p.components.find((c) => c.id === 'DD1')
  Object.assign(chip.part.ratings, data)
  const copy = await open(new TextEncoder().encode(serialize(p)))
  assert.equal(chip.part.ratings.riseNs, 22)
  assert.equal(chip.part.ratings.fallNs, 15)
  assert(!erc(project).some((i) => i.message.includes('несовместимые уровни')))
  assert(erc(copy).some((i) => i.message.includes('несовместимые уровни')))
})
test('IBIS refuses ambiguous, active or incomplete model assignments', () => {
  for (const bad of [
    sample.replace('1 1A A', '1 1A Y'),
    sample.replace('1 1A A', '2 1A A'),
    sample.replace('1 1A A', '1 1B A'),
    sample.replace('14 VCC POWER', ''),
    sample.replace('Model_type Input', 'Model_type I/O'),
    sample.replace('2.4/2n', '2.4/0'),
    sample.replace('Vinh=3', 'Vinh=0.5'),
    sample.replace('[Ramp]', '[External Model]'),
    sample.replace('[End]', '[Model] A\n[End]'),
    sample.replace('[End]', ''),
    sample.replace('[End]', '[Receiver Thresholds]\n[End]'),
    sample.replace('К155ЛА3', 'Other'),
    sample.replace('5.1', '10.0'),
    sample.replace('[End]', '[End] extra'),
  ])
    assert.throws(() => readIbis(bad, part))
})
