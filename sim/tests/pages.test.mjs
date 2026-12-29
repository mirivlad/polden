import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { memoryBus } from '../dist/memory-bus.js'
import { open, serialize, check } from '../dist/project.js'
import { networks, erc } from '../dist/circuit.js'
import { stockParts, validatePart, samePinout } from '../dist/parts.js'
import { computer } from '../dist/z80.js'
import { binaryROM } from '../dist/firmware.js'
const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const example = async () => open(await readFile('dist/Examples/z80-pages.psim'))
const at = (p, role) => p.labels.find((l) => l.at === role)
const bus = (p) =>
  memoryBus(
    p,
    networks(p),
    p.components.find((c) => c.model === 'ZCPU'),
    p.components.find((c) => c.model === 'V'),
  )
const part = (name) => stockParts.find((c) => c.marking === name)
test('DIP roles, new snapshots and physical image boundaries', async () => {
  for (const item of stockParts) validatePart(item)
  const pins = part('AS6C4008-55PCN').behavior.ports
  assert.deepEqual(
    [pins.a18, pins.a0, pins.d0, pins.cs, pins.oe, pins.we, pins.a15],
    [1, 12, 13, 22, 24, 29, 31],
  )
  assert.equal(part('MX29F004T').behavior.ports.a15, 3)
  assert.equal(part('К555АП5').behavior.ports.y0, 18)
  assert.equal(part('К555ИР23').behavior.ports.clk, 11)
  assert(samePinout(part('К555ТМ9'), part('SN74LS174N')))
  assert(!samePinout(part('К555ТМ9'), part('К555КП11')))
  const p = await example()
  const rom = p.components.find((c) => c.model === 'ROM')
  assert.equal(JSON.parse(serialize(p)).schemaVersion, 10)
  assert.throws(() => check({ ...p, schemaVersion: 9 }), /v10/)
  const image = await binaryROM(new File([new Uint8Array(524288)], 'full.rom'), 524288)
  p.resources = [image]
  rom.firmware = image.id
  assert.equal((await open(Buffer.from(serialize(p)))).resources[0].size, 524288)
  rom.imageOffset = 1
  assert.throws(() => check(p), /прошивку/)
})
test('real Z80 instruction loop selects 64 physical pages, probes obey wiring and do not write', async () => {
  const p = await example()
  assert.deepEqual(
    erc(p).filter((i) => i.code === 'error'),
    [],
  )
  for (const l of p.labels) if (!['VCC', 'GND'].includes(l.text)) l.text = 'X' + l.text
  const m = computer(await open(Buffer.from(serialize(p))), wasm)
  m.advance(8000)
  const snapshot = m.state(0xc000)
  assert(snapshot.halted)
  assert.equal(snapshot.registers[0] >> 8, 0xa5)
  assert.match(snapshot.map.join(), /C000 → RAM2:7C000 · банк 31/)
  assert.equal(snapshot.memory[0], 0x7f)
  assert.equal(m.state(0x4000).memory[0], 255)
  assert.deepEqual(m.state(0xc000), snapshot)
  assert(snapshot.trace.some((t) => t.driver === 'RAM1:00000'))
})
test('shared bus: Z reads, release, mirror, contention and illegal writes', async () => {
  const p = await example()
  const b = bus(p)
  assert.equal(b.cycle(0x4000).floating, true)
  for (let bank = 0; bank < 64; bank++) {
    b.cycle(0x7ffd, bank, true)
    b.cycle(0xc012, bank ^ 0x55)
  }
  for (let bank = 63; bank >= 0; bank--) {
    b.cycle(0x7ffd, bank, true)
    const r = b.cycle(0xc012)
    assert.equal(r.byte, bank ^ 0x55)
    assert.equal(r.offset, (bank & 31) * 16384 + 18)
    assert.equal(r.id, bank < 32 ? 'RAM1' : 'RAM2')
  }
  at(p, 'RAM2.cs').text = 'CS0'
  assert.throws(() => bus(p).cycle(0xc000), /RAM1.D0.*RAM2.D0/)
  assert.throws(() => bus(p).cycle(0xc000, 0), /RAM1.*RAM2/)
  at(p, 'RAM2.cs').text = 'CS1'
  at(p, 'RAM1.we').text = 'VCC'
  at(p, 'RAM1.oe').text = 'GND'
  assert.throws(() => bus(p).cycle(0xc000, 0), /CPU1.D0.*RAM1.D0/)
  at(p, 'RAM1.oe').text = 'RD'
  at(p, 'RAM1.cs').text = 'MREQ'
  at(p, 'RAM1.we').text = 'WR'
  at(p, 'ROM1.cs').text = 'VCC'
  assert.match(bus(p).inspect(0x4000).map.join(), /зеркало 0000/)
})

test('large-sheet zoom uses v11 only below the previous limit', async () => {
  const p = await example()
  p.view.zoom = 0.01
  const saved = serialize(p)
  assert.equal(JSON.parse(saved).schemaVersion, 11)
  assert.equal(serialize(await open(Buffer.from(saved))), saved)
  assert.throws(() => check({ ...p, schemaVersion: 10 }), /view.zoom/)
  p.view.zoom = 0.009
  assert.throws(() => check(p), /view.zoom/)
  p.view.zoom = 0.25
  assert.equal(JSON.parse(serialize(p)).schemaVersion, 10)
})

test('bus contention during a ROM write reports the instruction and target address', async () => {
  const p = await example()
  const image = await binaryROM(new File([Uint8Array.of(0x32, 0x34, 0x12)], 'probe.bin'))
  p.resources = [image]
  p.components.find((c) => c.model === 'ROM').firmware = image.id
  at(p, 'ROM1.oe').text = 'GND'
  const m = computer(p, wasm)
  assert.throws(() => m.advance(20), /PC 0000 · WR 1234 · Конфликт выходов CPU1.D0 и ROM1.D0/)
})
