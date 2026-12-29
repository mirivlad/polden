import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { memoryBus } from '../dist/memory-bus.js'
import { open, serialize } from '../dist/project.js'
import { networks } from '../dist/circuit.js'
import { resolvePinBoard } from '../dist/pin-board.js'
import { computer } from '../dist/z80.js'
import { stockParts, offsets } from '../dist/parts.js'

const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const example = () => open(readFileBuffer)
const readFileBuffer = await readFile('dist/Examples/z80-disk.psim')
function disk() {
  const bytes = new Uint8Array(655360)
  bytes.set([0x3e, 0xa5, 0x32, 0, 0x80, 0xc9])
  bytes.set([77, 83], 254)
  return { bytes, protected: false }
}
function bench(p, media) {
  const nets = networks(p)
  const one = (model) => p.components.find((c) => c.model === model)
  const { issues, clock } = resolvePinBoard(p, nets)
  assert.deepEqual(
    issues.filter((i) => i.code === 'error'),
    [],
  )
  const { cycle } = memoryBus(p, nets, one('ZCPU'), one('V'), clock, media)
  let t = 0
  const io = (addr, value) => cycle(addr, value, true, false, t).byte
  return {
    io,
    wait: (us) => {
      t += us * 3.5
    },
  }
}
test('Z80 executes loaded bytes, writes a sector copy and reports missing, protected and unsigned images', async () => {
  const p = await example()
  if (process.env.Z80_DISK)
    assert.deepEqual(Buffer.from(p.resources[0].data, 'base64'), await readFile(process.env.Z80_DISK))
  function run(media, values) {
    const m = computer(p, wasm, media)
    m.advance(80000)
    const s = m.state(0x8000, true)
    assert.deepEqual([...s.memory.slice(0, 3)], values)
    return s.disk
  }
  run([], [0, 128, 255])
  const source = disk()
  const copy = source.bytes.slice()
  source.protected = true
  run([source], [165, 0, 64])
  assert.deepEqual(source.bytes, copy)
  const m = disk()
  const changes = []
  m.onWrite = (offset) => changes.push(offset)
  const state = run([m], [165, 0, 0])
  assert.deepEqual(changes, [256])
  assert.equal(state.written, 1)
  assert.equal(state.read, 1)
  copy.set(copy.subarray(0, 256), 256)
  assert.deepEqual(m.bytes, copy)
  m.bytes[254] = 0
  assert.equal(run([m], [0, 0, 255]).written, 0)
})
test('DD98 selects all drives, DD91 drives only D6/D7 and interrupt clears on status read', async () => {
  const media = Array.from({ length: 4 }, disk)
  const { io, wait } = bench(await example(), media)
  for (let unit = 0; unit < 4; unit++) {
    const off = 4096 + 15 * 256
    media[unit].bytes.fill(0x10 + unit, off, off + 256)
    io(255, 0x1c | unit)
    io(95, 16)
    io(31, 0x8a)
    assert.equal(io(255), 63)
    wait(30)
    assert.equal(io(255), 63)
    for (let j = 0; j < 256; j++) {
      wait(j ? 32 : 2)
      assert.equal(io(255), 127)
      assert.equal(io(127), 0x10 + unit)
      assert.equal(io(255), 63)
    }
    wait(32)
    assert.equal(io(255), 191)
    assert.equal(io(31), 0)
    assert.equal(io(255), 63)
  }
})
test('seek, step, restore and read consecutive sectors, including last sector on cylinder 79', async () => {
  const medium = disk()
  const { io, wait } = bench(await example(), [medium])
  medium.bytes.set([172, 173], 655358)
  io(255, 0x1c)
  io(127, 78)
  io(31, 0x14)
  wait(467998)
  assert.equal(io(31) & 1, 1)
  wait(2)
  assert.equal(io(63), 78)
  io(31, 0x50)
  wait(6000)
  assert.equal(io(63), 79)
  io(95, 15)
  io(31, 0x90)
  for (let i = 0; i < 512; i++) {
    wait(32)
    if (io(255) === 63) wait(32)
    assert.equal(io(255), 127)
    assert.equal(io(127), i < 510 ? 0 : i - 338)
  }
  wait(32)
  assert.equal(io(95), 17)
  assert.equal(io(31), 16)
  io(31, 0)
  wait(474000)
  assert.equal(io(31), 4)
  assert.equal(io(63), 0)
})
test('missed byte, abort, sector not found, wrong side, wrong density and reset', async () => {
  const medium = disk()
  const { io, wait } = bench(await example(), [medium])
  io(255, 12)
  for (const sector of [0, 17]) {
    io(95, sector)
    io(31, 128)
    assert.equal(io(31), 16)
  }
  io(95, 1)
  io(31, 0x8a)
  assert.equal(io(31), 16)
  io(255, 0x4c)
  io(31, 128)
  assert.equal(io(31), 16)
  io(255, 12)
  io(31, 0xa0)
  wait(64)
  assert.equal(io(31), 4)
  io(31, 0x80)
  wait(9000)
  assert.equal(io(31), 4)
  io(31, 0xa0)
  wait(32)
  io(127, 42)
  io(31, 0xd8)
  assert.equal(io(255), 191)
  io(31, 0xd0)
  assert.equal(io(255), 63)
  io(31, 0xa0)
  wait(32)
  io(255, 0)
  wait(9000)
  assert.equal(io(255), 63)
  assert.deepEqual(medium.bytes, disk().bytes)
})
test('DD90 supply, pin 40 and wiring checked on alternate packages', async () => {
  const p = await example()
  const part = (name) => {
    const c = p.components.find((c) => c.id === 'DD90')
    c.part = stockParts.find((b) => b.marking === name)
    c.offsets = offsets(c.part)
  }
  const aux = p.components.find((c) => c.id === 'V2')
  aux.params.value = 5
  assert.throws(() => computer(p, wasm), /12 В/)
  aux.params.value = 12
  const raw = p.labels.find((l) => l.at === 'DD90.raw')
  raw.text = 'VDD'
  assert.throws(() => computer(p, wasm), /12 В/)
  raw.text = 'DIR'
  assert.throws(() => computer(p, wasm), /RAW/)
  raw.text = 'RAW'
  part('FD1793-01')
  const run = async () => {
    const m = computer(await open(Buffer.from(serialize(p))), wasm, [disk()])
    m.advance(80000)
    assert.equal(m.state(0x8000).disk.written, 1)
  }
  await run()
  part('MB8877A')
  const pin = p.labels.find((l) => l.at === 'DD90.vdd')
  pin.at = 'DD90.nc40'
  p.components = p.components.filter((c) => c !== aux)
  p.labels = p.labels.filter((l) => !l.at.startsWith('V2.'))
  pin.text = 'VCC'
  assert.throws(() => computer(p, wasm), /NC40/)
  p.labels = p.labels.filter((l) => l !== pin)
  await run()
})
