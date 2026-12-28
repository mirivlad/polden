import { writeFileSync } from 'node:fs'
import { sheet } from './sheet.mjs'
import assert from 'node:assert/strict'
import { memory } from './memory.mjs'

const board = await sheet(process.argv[2])
const m = memory(board)
const select = (bank) => (bank & 7) | ((bank & 56) << 2)
const page = 0xc000
const data = (bank, i) => (bank * 7 + i * 13 + 1) & 255
const probes = [0, 1, 2, 4, 8, 16, 32, 64, 127, 128, 256, 512, 1024, 2048, 4096, 8192, 16383]
for (const [address, signal] of [
  [0, '/IOW'],
  [1, 'WRH'],
]) {
  assert.deepEqual(m.port(address, 0).signals, [signal])
  assert.deepEqual(m.port(address).signals, [address ? 'RDH' : 'IOR'])
  assert.deepEqual(m.port(address, undefined, true).signals, [])
  m.v['IORQGE2/'] = 1
  assert.deepEqual(m.port(address).signals, [])
  m.v['IORQGE2/'] = 0
}
assert.equal(m.port(0x7ffd).selected, 0)
assert.equal(m.port(0x7fff, 1).selected, 0)
assert.equal(m.port(0xfffd, 1).selected, 0)
assert.equal(m.port(0x7ffd, 1).selected, 1)
assert.equal(m.port(0x3ffd, 2).selected, 1) // partial decode
assert.equal(m.access(page).offset, 128)
m.clear()
assert.equal(m.access(page).offset, 0)
for (let bank = 0; bank < 64; bank++) {
  assert.equal(m.port(0x7ffd, select(bank)).selected, 1)
  for (const [i, n] of probes.entries()) m.access(page + n, data(bank, i))
}
const table = ['bank,7FFD,chip,C000h,C001h,C080h,FFFFh']
const hex = (n) => n.toString(16).padStart(5, '0').toUpperCase()
for (let bank = 63; bank >= 0; bank--) {
  m.port(0x7ffd, select(bank))
  for (const [i, n] of probes.entries()) {
    const r = m.access(page + n)
    assert.equal(
      r.byte,
      data(bank, i),
      'Банк ' + bank + ' · ' + hex(page + n) + 'h → ' + r.id + ' · ' + hex(r.offset) + 'h',
    )
    assert.equal(r.id, bank & 8 ? 'DD28' : 'DD25')
    if (bank === 5 || bank === 2) assert.equal(m.access((bank === 5 ? 0x4000 : 0x8000) + n).byte, r.byte)
  }
  const offsets = [0, 1, 128, 16383].map((n) => m.access(page + n))
  table.push(
    [bank, hex(select(bank)).slice(-2), offsets[0].id, ...offsets.map((r) => hex(r.offset))].join(','),
  )
}
m.clear()
m.rom.bytes[0x8000] = 0x11
m.rom.bytes[0xc000] = 0xee
assert.equal(m.access(0).byte, 0x11)
m.port(0x7ffd, 16)
assert.equal(m.access(0).byte, 0xee)
const small = memory(board, 128)
small.port(0x7ffd, 0xe1)
assert.equal(small.access(page).offset, 32768)
assert.equal(small.access(page).id, 'DD25')
assert.equal(small.port(0x7ffd, 0).selected, 0)
assert.equal(small.access(page).offset, 32768)
small.clear()
assert.equal(small.access(page).offset, 0)
const broken = structuredClone(board)
broken.DD28.pins[21] = 'RCS0'
assert.throws(() => memory(broken).access(page), /DD25\.22.*DD28\.22/)
console.log('DD29 → DD30, XP9, 7FFD, DD36 and 64 × ' + probes.length + ' SRAM addresses OK')

if (process.argv[3]) writeFileSync(process.argv[3], table.join('\n') + '\n')
