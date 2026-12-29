import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { memoryBus } from '../dist/memory-bus.js'
import { open, serialize, check } from '../dist/project.js'
import { networks } from '../dist/circuit.js'
import { resolvePinBoard } from '../dist/pin-board.js'
import { computer } from '../dist/z80.js'
const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const v3 = process.env.PENTAGON_PROJECTS
const example = async (size) =>
  open(await readFile(v3 ? v3 + '/board' + size + '.psim' : 'dist/Examples/z80-banks-' + size + '.psim'))
const frame = 224 * 320
const port = 0x7ffd
const select = (n) => (n & 7) | ((n & 56) << 2)
const points = [0, ...Array.from({ length: 14 }, (_, i) => 1 << i), 0x3fff]
test('earlier scan projects retain their timing, invalid raster sizes rejected', async () => {
  const p = await example(128)
  const c = p.components.find((c) => c.model === 'SCAN')
  delete c.params.frameLines
  assert.equal(check(p).components.find((c) => c.model === 'SCAN').params.frameLines, 312)
  c.params.frameLines = 321
  assert.throws(() => check(p), /312/)
})
for (const size of [128, 1024]) {
  const count = size / 16
  test(size + ' KiB physical offsets, mirrored fixed windows and write protection', async () => {
    const p = await example(size)
    const nets = networks(p)
    const one = (model) => p.components.find((c) => c.model === model)
    const { clock, issues } = resolvePinBoard(p, nets)
    assert.deepEqual(
      issues.filter((i) => i.code === 'error'),
      [],
    )
    const bus = () => memoryBus(p, nets, one('ZCPU'), one('V'), clock)
    const { cycle } = bus()
    const out = (byte) => cycle(port, byte, true)
    assert.equal(cycle(0).offset, 0x8000)
    assert.equal(cycle(0xc000).offset, 0)
    out(16)
    assert.equal(cycle(0).offset, 0xc000)
    out(0)
    assert.equal(cycle(0).offset, 0x8000)
    const offsets = new Set()
    for (let n = 0; n < count; n++) {
      out(select(n))
      for (const [i, a] of points.entries()) {
        const { id, offset } = cycle(0xc000 + a, (n + i * 9) & 255)
        offsets.add(id + ':' + offset)
      }
    }
    assert.equal(offsets.size, count * points.length)
    for (let n = count - 1; n >= 0; n--) {
      out(select(n))
      for (const [i, a] of points.entries()) {
        const value = cycle(0xc000 + a).byte
        assert.equal(value, (n + i * 9) & 255)
        if (n === 5 || n === 2) assert.equal(cycle((n === 5 ? 0x4000 : 0x8000) + a).byte, value)
      }
    }
    out(0x21)
    assert.equal(cycle(0xc000).byte, size === 128 ? 1 : 9)
    out(2)
    assert.equal(cycle(0xc000).byte, size === 128 ? 1 : 2)
    const reset = bus()
    assert.equal(reset.cycle(0xc000).offset, 0)
    reset.cycle(port, 3, true)
    assert.notEqual(reset.cycle(0xc000).offset, 0)
  })
}
test('both configurations run the supplied ROM, compare divider, IRQ, FE input and two RGBI fields', async () => {
  const traces = []
  for (const size of [128, 1024]) {
    const p = await example(size)
    if (process.env.Z80_BANKS) {
      const image = await readFile(process.env.Z80_BANKS)
      image[4] = size / 16
      assert.deepEqual(Buffer.from(p.resources[0].data, 'base64'), image)
    }
    const m = computer(await open(Buffer.from(serialize(p))), wasm)
    // The sample history ends 16 T-states into the 32 T interrupt pulse.
    m.advance(frame * 3 + 224 * 248 + 15)
    const s = m.state(0x8000, true)
    assert.equal(s.warning, '')
    assert.deepEqual([...s.memory.slice(0, 6)], [0xa5, 2, 255, 90, size / 16, 0])
    assert.equal(s.picture.vertical, 48.828125)
    assert.equal(s.picture.horizontal, 15625)
    const trace = (id) => s.waveform.channels.find((c) => c.id === id).values
    assert.deepEqual([...trace('INT')], [...new Array(128).fill(1), ...new Array(128).fill(0)])
    traces.push(['CLK', 'INT', 'RGB1.PCLK', 'RGB1.VS', 'RGB1.HS'].map(trace))
    m.advance(16)
    assert.ok(
      m
        .state(0, true)
        .waveform.channels.find((c) => c.id === 'INT')
        .values.every((x) => x === 0),
    )
    m.advance(1)
    assert.equal(
      m
        .state(0, true)
        .waveform.channels.find((c) => c.id === 'INT')
        .values.at(-1),
      1,
    )
    m.key('MATRIX1.1', 1)
    m.advance(frame * 3)
    const alt = m.state(0x8000)
    assert.equal(alt.memory[1], s.memory[1] + 3)
    assert.equal(alt.memory[2], 253)
    const peek = m.state(0x4001)
    assert.match(peek.map.join('\n'), v3 ? /V 0001 → DD25:18081/ : /V 0001 → RAM1:1C001/)
    assert.match(peek.map.join('\n'), v3 ? /Щуп 4001 → DD25:18001/ : /Щуп 4001 → RAM1:14001/)
    for (let y = 24; y < 216; y++)
      for (let x = 32; x < 288; x++) {
        const i = y * 320 + x
        assert.equal(s.picture.pixels[i], 8 + ((x - 32) >> 5))
        assert.equal(alt.picture.pixels[i], s.picture.pixels[i] ^ 7)
      }
    m.key('MATRIX1.1', 0)
    m.key('MATRIX1.2', 1)
    m.advance(frame * 2)
    const locked = m.state(0x8000)
    assert.equal(locked.memory[5], size === 128 ? 64 : 65)
    if (size === 128) assert.match(locked.warning, /7FFD.*нет получателя/)
    else assert.equal(locked.warning, '')
    m.key('MATRIX1.2', 0)
    m.advance(frame * 3)
    assert.equal(m.state().picture.pixels[7800], size === 128 ? 13 : 10)
  }
  assert.deepEqual(...traces)
})
