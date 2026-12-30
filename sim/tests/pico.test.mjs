import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pico } from '../dist/pico.js'
import { open, serialize } from '../dist/project.js'

const project = async () => open(await readFile('dist/Examples/pico.psim'))
test('Pico XIP, TIMER0 interrupt, 12-bit ADC and closed-loop control after transfer', async () => {
  const p = await project()
  const bytes = Buffer.from(p.resources[0].data, 'base64')
  const b = pico(await open(Buffer.from(serialize(p))))
  assert.equal(b.state().pc, bytes.readUInt32LE(4) - 1)
  assert.equal(b.state().registers[13], 0x20042000)
  assert.equal(b.advance(6000000, bytes.readUInt32LE(64) - 1), true)
  assert.ok(Math.abs(b.state().cycles - 5000000) < 1000)
  b.advance(5000000)
  const f = b.state()
  assert.equal(f.heat[0].power, 5)
  assert.match(f.serial, /^\++$/)
  assert.equal(f.levels.LED1, 1)
  assert.match(f.screens[0].lines[1], /SET:30 HEAT:ON/)
  const temp = 40 - 20 * Math.exp(-(f.sample.cycle - f.heat[0].edge.cycle) / 250000000)
  assert.equal(f.sample.code, Math.floor(((0.5 + 0.04 * temp) * 4096) / 3.3))
  b.change('SET', 1)
  b.advance(10000000)
  assert.match(b.state().screens[0].lines[1], /SET:31/)
  b.change('HEAT1.fault', 1)
  b.advance(10000000)
  assert.equal(b.state().heat[0].power, 0)
  assert.match(b.state().serial, /!$/)
  assert.match(b.state().screens[0].lines[0], /SENSOR ERROR/)
})
test('Pico rejects incompatible startup vectors and 5 V on GPIO', async () => {
  const p = await project()
  const wrong = structuredClone(p)
  wrong.resources[0].size = 8
  wrong.resources[0].data = 'AAAAAAAAAAA='
  assert.throws(() => pico(wrong), /Thumb/)
  p.wires.push({ id: 'W99', a: 'PICO1.gp1', b: 'PICO1.vsys', bends: [] })
  assert.throws(() => pico(p), /5 В/)
})
