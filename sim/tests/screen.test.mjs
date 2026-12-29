import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { open, serialize, pinPositions } from '../dist/project.js'
import { computer } from '../dist/z80.js'
import { binaryROM } from '../dist/firmware.js'
const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const example = async () => open(await readFile('dist/Examples/z80-screen.psim'))
const pin = (p, at) => p.labels.find((l) => l.at === at)
const frame = 224 * 312

test('48 KiB external RAM diagnostic boots and scans the actual display file', async () => {
  const p = await example()
  if (process.env.Z80_SCREEN) {
    const rom = await binaryROM(new File([await readFile(process.env.Z80_SCREEN)], 'screen.bin'))
    assert.equal(rom.sha256, p.resources[0].sha256)
    p.resources = [rom]
  }
  const m = computer(await open(Buffer.from(serialize(p))), wasm)
  m.advance(5000000)
  const s = m.state(0x5c00, true)
  assert.equal(s.warning, '')
  assert.equal(s.hz, 3500000)
  assert.equal(s.memory[0], 0xa5)
  assert.equal(s.memory[2], 255)
  assert.ok(s.memory[1] > 0)
  const tone = s.audio.meters[0].tone
  assert.ok(tone.hz > 900 && tone.hz < 1000)
  assert.equal(tone.peak, 15)
  const { pixels, width, height, horizontal, vertical } = s.picture
  assert.deepEqual([width, height, horizontal, vertical], [320, 240, 15625, s.hz / frame])
  assert.match(m.state(0x4001).map.join('\n'), /V 0001 → RAM1:00001 = 01/)
  assert.equal(pixels[0], 1)
  for (let y = 0; y < 192; y++)
    for (let x = 0; x < 256; x++) {
      const ink = x & 8 ? y & 7 : 7 - (y & 7)
      const expected = 8 + ((x >> 5) ^ ((x & 7) === 7 - ink ? 7 : 0))
      assert.equal(pixels[(y + 24) * 320 + x + 32], expected, 'pixel ' + x + ',' + y)
    }
  m.key('MATRIX1.1', 1)
  m.advance(frame * 2)
  const next = m.state(0x5c00)
  assert.equal(next.memory[1], s.memory[1] + 2)
  assert.equal(next.memory[2], 253)
  assert.equal(next.picture.pixels[0], 3)
  assert.equal(next.picture.serial, s.picture.serial + 2)
})

test('video address mismatch is measurable without changing CPU reads', async () => {
  const p = await example()
  pin(p, 'DD3.b0').text = 'GND'
  const m = computer(p, wasm)
  m.advance(frame)
  const data = m.state(0x4001).map.join('\n')
  assert.match(data, /Щуп 4001 → RAM1:00001/)
  assert.match(data, /V 0001 → RAM1:00000/)
  assert.equal(m.state().picture.pixels[32 + 24 * 320], m.state().picture.pixels[40 + 24 * 320])
})

test('alias on SRAM address pins is caught by the firmware before interrupts', async () => {
  const p = await example()
  pin(p, 'RAM2.a14').text = 'GND'
  const m = computer(p, wasm)
  m.advance(3500000)
  const result = m.state(0x5c00)
  assert.equal(result.memory[0], 0xee)
  assert.equal(result.halted, true)
  assert.equal(result.picture.pixels[0], 2)
})

test('scan module has separate pins and requires valid wiring', async () => {
  const p = await example()
  const pins = pinPositions(
    p.components.find((c) => c.id === 'SCAN1'),
    p,
  )
  assert.equal(new Set(pins.map((q) => q.x + ',' + q.y)).size, 37)
  for (const [key, value, message] of [
    ['SCAN1.pclk', 'CLK', /PCLK/],
    ['RGB1.pclk', 'CLK', /PCLK/],
    ['CPU1.int', 'VCC', /INT/],
    ['SCAN1.reset', 'VCC', /RESET/],
  ]) {
    const project = await example()
    pin(project, key).text = value
    assert.throws(() => computer(project, wasm), message)
  }
})
