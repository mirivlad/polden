import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { open, serialize } from '../dist/project.js'
import { computer } from '../dist/z80.js'

const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const board = async () => open(await readFile('dist/Examples/z80-rgb.psim'))
const pin = (p, name) => p.labels.find((l) => l.at === 'RGB1.' + name)
const clock = (p) => p.components.find((c) => c.model === 'ZGEN')
function run(p) {
  const m = computer(p, wasm)
  m.advance(2138)
  return m.state(0, true)
}
test('RGBI screen and sync are derived from divider wires across arbitrary block boundaries', async () => {
  const p = await board()
  const m = computer(p, wasm)
  assert.equal(m.hz, 51200)
  m.advance(2046)
  assert.equal(m.state().picture, undefined)
  m.advance(1)
  const { picture } = m.state()
  assert.equal(picture.width, 32)
  assert.equal(picture.height, 32)
  assert.equal(picture.vertical, 50)
  assert.equal(picture.horizontal, 3200)
  assert.deepEqual(
    picture.pixels,
    Uint8Array.from({ length: 1024 }, (_, j) => ((j % 32) >> 2) + (j >= 512 ? 8 : 0)),
  )
  m.advance(91)
  const data = m.state(0, true)
  const reopened = run(await open(Buffer.from(serialize(p))))
  assert.deepEqual(data.waveform, reopened.waveform)
  assert.deepEqual(data.picture, reopened.picture)
  for (const [id, hz] of [
    ['RGB1.HS', 3200],
    ['RGB1.VS', 50],
    ['RGB1.PCLK', 204800],
  ]) {
    const signal = data.waveform.channels.find((c) => c.id === id).values
    const edges = Array.from(signal.keys()).filter((i) => signal[i - 1] === 0 && signal[i] === 1)
    assert.equal(Math.round(1 / ((edges[1] - edges[0]) * data.waveform.step)), hz)
  }
  clock(p).params.frequency *= 2
  const faster = run(p).picture
  assert.deepEqual(faster.pixels, picture.pixels)
  assert.equal(faster.horizontal, 6400)
  assert.equal(faster.vertical, 100)
})
test('real wiring determines color, brightness, pixel pitch and sync faults', async () => {
  const p = await board()
  pin(p, 'b').text = 'GND'
  pin(p, 'i').text = 'VCC'
  const changed = run(p).picture
  assert.deepEqual(
    changed.pixels,
    Uint8Array.from({ length: 1024 }, (_, j) => (((j % 32) >> 2) & 6) | 8),
  )
  pin(p, 'pclk').text = 'Q0'
  assert.equal(run(p).picture.width, 16)
  for (const key of ['pclk', 'hs', 'vs']) {
    const label = pin(p, key)
    const good = label.text
    for (const level of ['GND', 'VCC', 'DISCONNECTED']) {
      label.text = level
      const { picture } = run(p)
      assert.equal(picture.pixels.length, 0)
      assert.match(picture.message, new RegExp(key.toUpperCase()))
    }
    label.text = good
  }
  assert.equal(run(p).picture.message, '')
})
