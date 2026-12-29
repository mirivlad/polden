import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { open, serialize } from '../../../dist/project.js'
import { computer } from '../../../dist/z80.js'
import { memoryBus } from '../../../dist/memory-bus.js'
import { networks } from '../../../dist/circuit.js'
import { resolvePinBoard } from '../../../dist/pin-board.js'

const raw = readFileSync(process.argv[2])
const p = await open(raw)
const dir = process.argv[3]
mkdirSync(dir, { recursive: true })
const save = (name, data) => writeFileSync(dir + '/' + name, data)
const hash = (b) => createHash('sha256').update(b).digest('hex')
const wasm = new WebAssembly.Module(readFileSync(new URL('../../../dist/z80.wasm', import.meta.url)))
const disk = new Uint8Array(655360)
disk.set([0x3e, 0xa5, 0x32, 0, 0x80, 0xc9])
for (let i = 6; i < 254; i++) disk[i] = i
disk.set([77, 83], 254)
const m = computer(p, wasm, [{ bytes: disk, protected: true }])
const frame = 224 * 320
assert.equal(m.hz, 3500000)
const trace = []
function sample(n) {
  m.advance(n)
  const s = m.state(0x8000, true)
  assert.equal(s.warning, '')
  trace.push(...s.trace.filter((t) => t.cycle > (trace.at(-1)?.cycle ?? -1)))
  return s
}
const pre = sample(180)
assert.ok(pre.trace.some((t) => t.driver === 'DD36:0FD00'))
assert.ok(pre.trace.some((t) => t.driver === 'DD36:07D01'))
sample(500)
sample(28700)
const s = sample(frame * 4 - 29380)
assert.deepEqual([...s.memory.slice(0, 10)], [165, 3, 255, 15, 64, 0, 0, 165, 0, 195])
assert.equal(s.disk.read, 1)
assert.equal(s.disk.written, 0)
assert.equal(s.picture.vertical, 48.828125)
assert.equal(s.picture.horizontal, 15625)
const tones = s.audio.chips.map((c) => [c.id, c.channels[0].hz, c.channels[0].peak])
assert.deepEqual(tones, [
  ['DD110', 625, 12],
  ['DD111', 875, 12],
])
m.key('MATRIX1.1', 1)
m.key('KEMP1.0', 1)
m.key('KEMP1.4', 1)
const alt = sample(frame * 3)
assert.equal(alt.memory[1], s.memory[1] + 3)
assert.equal(alt.memory[2], 253)
assert.equal(alt.memory[8], 17)
assert.equal(alt.memory[9], 195)
for (let y = 24; y < 216; y++)
  for (let x = 32; x < 288; x++) {
    const i = y * 320 + x
    assert.equal(s.picture.pixels[i], 8 + ((x - 32) >> 5))
    assert.equal(alt.picture.pixels[i], s.picture.pixels[i] ^ 7)
  }
const irq = sample(224 * 248 + 15)
const { channels, step, end } = irq.waveform
assert.deepEqual(
  [...channels.find((c) => c.id === 'INT').values],
  [...new Array(128).fill(1), ...new Array(128).fill(0)],
)
save(
  'bus.csv',
  [
    'cycle,pc,kind,address,data,driver,target',
    ...trace.map((t) => [t.cycle, t.pc, t.kind, t.address, t.data, t.driver, t.target].join(',')),
  ].join('\n') + '\n',
)
save(
  'irq.csv',
  [
    ['seconds', ...channels.map((c) => c.id)].join(','),
    ...Array.from(channels[0].values, (_, i) =>
      [(end - channels[0].values.length + i) * step, ...channels.map((c) => c.values[i])].join(','),
    ),
  ].join('\n') + '\n',
)
function variant() {
  return JSON.parse(serialize(p))
}
const removed = variant()
removed.components = removed.components.filter((c) => !c.id.startsWith('EXT'))
removed.labels = removed.labels.filter((l) => !l.at.startsWith('EXT'))
removed.labels.find((l) => l.at === 'DD24.a4').text = 'GND'
const bare = computer(await open(Buffer.from(JSON.stringify(removed))), wasm)
bare.key('KEMP1.0', 1)
bare.advance(frame * 4)
const without = bare.state()
assert.deepEqual([...without.memory.slice(6, 10)], [128, 0, 1, 1])
const fault = variant()
fault.labels.find((l) => l.at === 'DD28.a18').text = 'GND'
const broken = computer(await open(Buffer.from(JSON.stringify(fault))), wasm)
broken.advance(frame)
const failure = broken.state()
assert.equal(failure.memory[0], 238)
assert.equal(failure.memory[5], 31)
save(
  'fault.csv',
  [
    'cycle,pc,kind,address,data,driver,target',
    ...failure.trace.map((t) => [t.cycle, t.pc, t.kind, t.address, t.data, t.driver, t.target].join(',')),
  ].join('\n') + '\n',
)
console.log('ROM, disk boot, two screens, IRQ, PSGs, keyboard, Kempston, NemoBus and DD28 fault OK')
const nets = networks(p)
const { clock } = resolvePinBoard(p, nets)
const at = (id) => p.components.find((c) => c.id === id)
const { cycle } = memoryBus(p, nets, at('DD13'), at('V1'), clock)
cycle(0x8100, undefined, false, true)
const select = (n) => cycle(0x7ffd, (n & 7) | ((n & 56) << 2), true)
const pattern = (n, x) => (n * 73 + x * 17 + (x >> 8) * 29) & 255
const hit = new Uint8Array(1 << 20)
for (let n = 0; n < 64; n++) {
  select(n)
  for (let x = 0; x < 16384; x++) cycle(0xc000 + x, pattern(n, x))
}
for (let n = 63; n >= 0; n--) {
  select(n)
  const id = n & 8 ? 'DD28' : 'DD25'
  for (let x = 0; x < 16384; x++) {
    const r = cycle(0xc000 + x)
    assert.equal(r.byte, pattern(n, x))
    assert.equal(r.id, id)
    const position = (id === 'DD28' ? 524288 : 0) + r.offset
    assert.equal(hit[position], 0)
    hit[position] = 1
  }
}
assert.ok(hit.every((v) => v === 1))
const result = {
  project: hash(raw),
  firmware: p.resources[0].sha256,
  components: p.components.length,
  bytes: hit.length,
  tones,
  horizontal: s.picture.horizontal,
  vertical: s.picture.vertical,
  frames: [s.memory[1], alt.memory[1]],
  base: [...s.memory.slice(0, 10)],
  controls: [...alt.memory.slice(0, 10)],
  unplugged: [...without.memory.slice(6, 10)],
  disk: s.disk,
  defect: [failure.memory[0], failure.memory[5]],
  screen: [hash(s.picture.pixels), hash(alt.picture.pixels)],
}
save('measurements.json', JSON.stringify(result, null, 2) + '\n')
console.log('Verified every physical SRAM address:', hit.length)
