import { sheet } from './sheet.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { memory } from './memory.mjs'

const m = memory(await sheet(process.argv[2]))
const image = readFileSync(process.argv[3])
if (!image.length || image.length > 16384) throw Error('Нужен образ одной страницы 1…16384 байт')
m.rom.bytes.set(image, 0x8000)
const core = new WebAssembly.Instance(
  new WebAssembly.Module(readFileSync(new URL('../../../public/z80.wasm', import.meta.url))),
).exports
core.init()
let data = 255,
  pc = 0,
  held = 0,
  writes = 0,
  reads = 0,
  ports = 0,
  border = 0
// The only clocked address inputs in this fixture change on a decoded port write.
// Cache immutable reads only until that edge. Every SRAM access still traverses the pins.
const romReads = new Map()
const values = new Set()
const trace = []
const limit = Number(process.argv[4] || 10000000)
if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Укажите число тактов')
for (let t = 1; t <= limit; t++) {
  const pins = core.tick(data, 0)
  const address = pins & 65535
  if (pins < 0) pc = address
  const request = pins & 0x1e00ffff
  if (!(pins & 0x18000000)) {
    held = 0
    continue
  }
  if (request === held) continue
  held = request
  const byte = pins & 0x10000000 ? (pins >>> 16) & 255 : undefined
  if (pins & 0x02000000) {
    if (byte === undefined && romReads.has(address)) {
      data = romReads.get(address)
      reads++
      continue
    }
    const r = m.access(address, byte)
    if (r.id === 'DD36') romReads.set(address, r.byte)
    if (byte === undefined) {
      data = r.byte
      reads++
    } else writes++
  } else if (pins & 0x04000000) {
    if (byte === undefined) data = 255
    if (m.port(address, byte).selected) {
      if (trace.length < 16) trace.push([t, pc.toString(16), address.toString(16), byte])
      ports++
      values.add(byte)
      romReads.clear()
    }
    if (!(address & 1) && byte !== undefined) border = byte & 7
  }
}
console.log({ limit, pc: pc.toString(16), reads, writes, ports, border, values: values.size, trace })
if (process.argv[5]) {
  const video = new Uint8Array(6912)
  for (let i = 0; i < video.length; i++) video[i] = m.access(0x4000 + i).byte
  writeFileSync(process.argv[5], video)
}
