import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { memoryBus } from '../dist/memory-bus.js'
import { open, serialize } from '../dist/project.js'
import { networks } from '../dist/circuit.js'
import { stockParts, matches, samePinout } from '../dist/parts.js'
import { computer } from '../dist/z80.js'
import { binaryROM } from '../dist/firmware.js'
const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const example = async () => open(await readFile('dist/Examples/z80-ports.psim'))
const pin = (p, at) => p.labels.find((l) => l.at === at)
const part = (name) => stockParts.find((x) => x.marking === name)
const bus = (p) =>
  memoryBus(
    p,
    networks(p),
    p.components.find((c) => c.model === 'ZCPU'),
    p.components.find((c) => c.model === 'V'),
  )
test('inverting bus drivers and Yamaha package have distinct passports and mappings', () => {
  const chip = part('YM2149F')
  const { outa, outb, outc, clk, reset, a9, a8, sel, bdir, bc2, bc1, d0, d7 } = chip.behavior.ports
  assert.deepEqual(
    [outa, outb, outc, clk, reset, a9, a8, sel, bdir, bc2, bc1, d0, d7],
    [4, 3, 38, 22, 23, 24, 25, 26, 27, 28, 29, 37, 30],
  )
  assert(matches(part('К555АП3'), 'K555AP3', 5, 18, 10, 8))
  assert(!matches(part('К555АП3'), 'K555AP3', 5, 17, 10, 8))
  assert(matches(part('КР1533АП3'), 'KR1533AP3', 4.6, 9, 10, 8))
  assert(samePinout(part('К555АП3'), part('SN74LS240N')))
  assert(!samePinout(part('К555АП3'), part('К555АП5')))
})
test('keyboard scan follows the row and data wires, non-selected rows are isolated', async () => {
  const p = await example()
  const b = bus(p)
  for (let i = 0; i < 40; i++) {
    const a = 0xfffe ^ (256 << ((i / 5) | 0))
    assert(b.key('MATRIX1.' + i, true))
    assert.equal(b.cycle(a, undefined, true).byte, 255 ^ (1 << (i % 5)))
    assert.equal(b.cycle(0xfffe, undefined, true).byte, 255)
    b.key('MATRIX1.' + i, false)
    assert.equal(b.cycle(a, undefined, true).byte, 255)
  }
  b.key('MATRIX1.1', true)
  b.key('MATRIX1.5', true)
  assert.equal(b.cycle(0xfcfe, undefined, true).byte, 252)
  assert.equal(b.cycle(0x1f, undefined, true).byte, 0)
  for (let i = 0; i < 8; i++) {
    b.key('KEMP1.' + i, true)
    assert.equal(b.cycle(0x1f, undefined, true).byte, 1 << i)
    b.key('KEMP1.' + i, false)
  }
  assert(b.cycle(0, undefined, true).floating)
  pin(p, 'MATRIX1.ka0').text = 'A11'
  const other = bus(p)
  other.key('MATRIX1.0', true)
  assert.equal(other.cycle(0xfefe, undefined, true).byte, 255)
  assert.equal(other.cycle(0xf7fe, undefined, true).byte, 254)
  pin(p, 'DD4.oe1').text = 'KB_SEL'
  assert.throws(() => bus(p).cycle(0xfefe, undefined, true), /DD3.*DD4/)
})
test('YM2149 register bus, output edges, SELECT, reset and tone probe wiring', async () => {
  const p = await example()
  const b = bus(p)
  const write = (r, v) => {
    b.cycle(0xfffd, r, true)
    b.cycle(0xbffd, v, true)
  }
  write(0, 100)
  write(1, 0xf0)
  assert.equal(b.cycle(0xfffd, undefined, true).byte, 0)
  write(7, 0x3e)
  write(8, 12)
  assert.equal(b.cycle(0xfffd, undefined, true).byte, 12)
  const samples = Array.from({ length: 4000 }, (_, i) => b.audio(i).chips[0].channels[0].level)
  const edges = Array.from(samples.keys()).filter((i) => samples[i] && !samples[i - 1])
  assert.deepEqual(edges, [800, 2400])
  assert.equal(Math.max(...samples), 12)
  assert.equal(b.audio(3000).chips[0].channels[0].hz, 1600000 / (edges[1] - edges[0]))
  assert.equal(b.audio(3000).chips[0].channels[1].peak, 0)
  b.cycle(0xfffd, 0x18, true)
  assert(b.cycle(0xfffd, undefined, true).floating)
  assert.equal(bus(p).audio(3000).chips[0].regs[8], 0)
  pin(p, 'PSG1.sel').text = 'GND'
  pin(p, 'AUDIO1.signal').text = 'CH_C'
  const m = computer(p, wasm)
  m.advance(20000)
  const { chips, meters } = m.state().audio
  assert.deepEqual(
    chips[0].channels.map((c) => c.hz),
    [500, 250, 200],
  )
  assert.equal(meters[0].channel, 2)
  pin(p, 'AUDIO1.signal').text = 'FLOATING'
  assert.throws(() => computer(p, wasm), /SIGNAL/)
})
test('user ROM scans matrix and joystick and reads back R8 after reopening', async () => {
  const p = await example()
  if (process.env.Z80_PORTS) {
    const rom = await binaryROM(new File([await readFile(process.env.Z80_PORTS)], 'ports.bin'))
    assert.equal(rom.sha256, p.resources[0].sha256)
    p.resources = [rom]
  }
  const m = computer(await open(Buffer.from(serialize(p))), wasm)
  m.key('KEMP1.0', 1)
  m.key('KEMP1.4', 1)
  m.key('MATRIX1.1', 1)
  m.key('MATRIX1.6', 1)
  m.advance(21000)
  const state = m.state()
  assert.equal(state.warning, '')
  assert.deepEqual(Array.from(state.memory.slice(0, 10)), [253, 253, 255, 255, 255, 255, 255, 255, 17, 12])
  assert.deepEqual(
    state.audio.chips[0].channels.map((c) => [c.hz, c.peak]),
    [
      [1000, 12],
      [500, 10],
      [400, 8],
    ],
  )
  assert.deepEqual(m.state().audio, state.audio)
  m.key('MATRIX1.1', 0)
  m.advance(5000)
  assert.equal(m.state().memory[0], 255)
  assert.equal(m.state().memory[1], 253)
})
test('241 enables its second group with a high level, 244 with a low level', async () => {
  for (const name of ['SN74LS241N', 'SN74S241N', 'SN74S244N']) {
    const p = await example()
    const c = p.components.find((c) => c.id === 'DD3')
    c.part = part(name)
    const high = name.includes('241')
    assert.equal(c.part.package.pins[18].label, high ? 'OE2' : '/OE2')
    pin(p, 'DD3.oe2').text = high ? 'KB_SEL' : 'VCC'
    const b = bus(p)
    b.key('MATRIX1.4', true)
    assert(b.cycle(0xfefe, undefined, true).floating)
    // Decode the opposite polarity by an existing, unused NOR gate.
    if (high) {
      pin(p, 'DD6.a4').text = pin(p, 'DD6.b4').text = 'KB_SEL'
      p.labels.push({ id: 'ACTIVE', at: 'DD6.y4', x: 0, y: 0, text: 'ALLOW' })
    }
    pin(p, 'DD3.oe2').text = high ? 'ALLOW' : 'KB_SEL'
    const correct = bus(p)
    correct.key('MATRIX1.4', true)
    assert.equal(correct.cycle(0xfefe, undefined, true).byte, 0xef)
    assert.equal(correct.cycle(0x1f, undefined, true).byte, 0)
  }
})
