import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { open, serialize } from '../dist/project.js'
import { binaryROM } from '../dist/firmware.js'
import { computer } from '../dist/z80.js'

const wasm = new WebAssembly.Module(await readFile(process.env.Z80_WASM ?? 'dist/z80.wasm'))
const project = async () => open(await readFile('dist/Examples/z80.psim'))
const bin = (bytes) => binaryROM(new File([bytes], 'own.bin'))
async function flash(bytes) {
  const p = await project()
  const file = await bin(bytes)
  p.resources = [file]
  p.components.find((c) => c.model === 'ROM').firmware = file.id
  return p
}

test('Z80 user ROM, bus order, M1, stack, IM 1 and interrupt return', async () => {
  const bytes = new Uint8Array(64)
  // LD SP,9000 / LD A,41 / LD (8000),A / LD A,(8000) / OUT / IM 1 / EI / NOP / HALT
  bytes.set([0x31, 0, 0x90, 0x3e, 0x41, 0x32, 0, 0x80, 0x3a, 0, 0x80, 0xd3, 0x20, 0xed, 0x56, 0xfb, 0, 0x76])
  bytes.set([0xdb, 0x10, 0xd3, 0x20, 0xed, 0x4d], 0x38)
  const b = computer(await flash(bytes), wasm)
  b.key('KEY1', 66)
  const boundaries = []
  for (let i = 0; i < 12; i++) {
    const s = b.state()
    boundaries.push('PC ' + [s.cycles - 1, s.pc, s.registers[6]].join(' '))
    b.advance(1000, undefined, true)
  }
  const f = b.state()
  assert(f.halted)
  assert.equal(f.memory[0x8000], 65)
  assert.equal(f.cycles - 1, 123)
  assert.equal(f.terminals[0].lines[0], 'AB')
  assert.deepEqual(
    f.trace.filter((e) => e.kind === 'INT').map((e) => e.cycle - 1),
    [72],
  )
  assert.equal(boundaries[8], 'PC 83 56 36862')
  assert.equal(boundaries[11], 'PC 119 17 36864')
  if (process.env.Z80_REFERENCE) {
    const ref = execFileSync(process.env.Z80_REFERENCE, [], { input: bytes, encoding: 'utf8' })
      .trim()
      .split('\n')
    assert.deepEqual(
      boundaries,
      ref.filter((s) => s.startsWith('PC')),
    )
    assert(ref.includes('INT 70 13'))
    assert.equal(ref.at(-1), 'END ' + (f.cycles - 1))
    assert.deepEqual(
      f.trace.filter((e) => e.kind !== 'INT').map((e) => [e.kind, e.address, e.data].join(' ')),
      ref.filter((s) => !/^(PC|END|INT)/.test(s)),
    )
  }
})

test('monitor boots after project transfer and reads only the wired keyboard', async () => {
  const p = await project()
  const b = computer(await open(new TextEncoder().encode(serialize(p))), wasm)
  b.advance(10000)
  assert(b.state().halted)
  b.key('KEY1', 43)
  assert(b.advance(200, 0x38))
  assert.equal(b.state().pc, 56)
  b.advance(5000)
  assert.deepEqual(Array.from(b.state().memory.slice(32768, 32770)), [1, 43])
  assert(b.state().terminals[0].lines.includes('> 01'))
  p.wires = p.wires.filter((w) => w.a !== 'KEY1.int')
  const disconnected = computer(p, wasm)
  disconnected.key('KEY1', 43)
  disconnected.advance(10000)
  assert.equal(disconnected.state().memory[0x8000], 0)
  assert(!disconnected.state().trace.some((e) => e.kind === 'INT'))
  p.labels = p.labels.filter((l) => l.at !== 'KEY1.d')
  assert.throws(() => computer(p, wasm), /KEY1.D/)
})

test('Z80 ROM bounds, write protection, tri-state reads and overlapping drivers', async () => {
  await assert.rejects(bin(new Uint8Array(0)), /65 536/)
  await assert.rejects(bin(new Uint8Array(65537)), /65 536/)
  const large = await flash(new Uint8Array(32769))
  assert.throws(() => computer(large, wasm), /больше окна/)
  const b = computer(await flash(new Uint8Array([0x3e, 42, 0x32, 0, 0, 0x76])), wasm)
  b.advance(50)
  assert.equal(b.state().memory[0], 0x3e)
  assert.match(b.state().warning, /PC 0002 .*WR! 0000/)
  const p = await flash(new Uint8Array([0x3a, 0, 0x80, 0x76]))
  const dec = p.components.find((c) => c.model === 'DEC').params
  dec.size1 = 0
  const gap = computer(p, wasm)
  gap.advance(50)
  assert.match(gap.state().warning, /PC 0000 .*RD 8000 .*Z/)
  assert.equal(gap.state().registers[0] >> 8, 255)
  dec.size1 = 1
  dec.base1 = 32767
  assert.throws(() => computer(p, wasm), /Конфликт драйверов D .*7FFF/)
  dec.base1 = 65535
  p.components.find((c) => c.model === 'TTY').params.port = 17
  assert.throws(() => computer(p, wasm), /Перекрытие портов/)
  dec.size1 = 2
  assert.throws(() => serialize(p), /размеры окон/)
})
