import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pico2 } from '../dist/pico2.js'
import { open, serialize } from '../dist/project.js'

const wasm = new WebAssembly.Module(await readFile(process.env.RV_WASM || 'dist/rv32.wasm'))
const project = async () => open(await readFile('dist/Examples/pico2.psim'))

test('Pico 2 SRAM entry, timer trap at equality, ADC and feedback survive transfer', async () => {
  const p = await project()
  const b = pico2(await open(Buffer.from(serialize(p))), wasm)
  assert.equal(b.state().pc, 0x20000000)
  assert.equal(b.state().registers.length, 32)
  assert.deepEqual(b.state().sram, new Uint8Array(Buffer.from(p.resources[0].data, 'base64').subarray(0, 32)))
  // The linked diagnostic places mtvec immediately after its two entry instructions.
  assert.equal(b.advance(6100000, 0x20000008), true)
  assert.equal(b.state().cycles, 6000000)
  assert.ok(b.state().registers[2] > 0x20081000 && b.state().registers[2] <= 0x20082000)
  b.advance(6000000)
  const f = b.state()
  assert.equal(f.levels.LED1, 1)
  assert.match(f.serial, /^\++$/)
  const temp = 40 - 20 * Math.exp(-(f.sample.cycle - f.heat[0].edge.cycle) / 300000000)
  assert.equal(f.sample.code, Math.floor(((0.5 + 0.04 * temp) * 4096) / 3.3))
  assert.match(f.screens[0].lines[1], /SET:30 HEAT:ON/)
  b.change('SET', 1)
  b.advance(12000000)
  assert.match(b.state().screens[0].lines[1], /SET:31/)
  b.change('HEAT1.fault', 1)
  b.advance(12000000)
  assert.equal(b.state().heat[0].power, 0)
  assert.match(b.state().serial, /!$/)
  assert.match(b.state().screens[0].lines[0], /SENSOR ERROR/)
})
test('Pico 2 rejects compressed entry and an unsupported peripheral', async () => {
  const p = await project()
  const load = (hex) => {
    const data = Buffer.from(hex, 'hex')
    Object.assign(p.resources[0], { size: data.length, data: data.toString('base64') })
    return pico2(p, wasm)
  }
  assert.throws(() => load('01000100'), /RV32IM/)
  // lui a0,0x50000; lw a1,0(a0)
  assert.throws(() => load('3705005083250500').advance(10), /0x50000000/)
})
