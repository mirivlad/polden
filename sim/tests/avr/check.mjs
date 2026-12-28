import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { board } from '../../dist/avr.js'
import { intelHex } from '../../dist/firmware.js'
import { blank } from '../../dist/project.js'
import { encode, digest } from '../../dist/resources.js'

for (const name of ['FIRST', 'SECOND']) {
  const path = 'tests/avr/' + name
  const p = blank()
  const bytes = intelHex(readFileSync(path + '.hex', 'utf8'))
  p.resources.push({
    id: 'rom',
    type: 'image',
    size: bytes.length,
    data: encode(bytes),
    sha256: await digest(bytes),
  })
  p.components.push(
    { id: 'AVR1', model: 'AVR', params: { frequency: 16000000 }, firmware: 'rom', x: 0, y: 0, turn: 0 },
    { id: 'V1', model: 'V', params: { value: 5 }, x: 0, y: 0, turn: 0 },
  )
  p.wires.push({ a: 'AVR1.vcc', b: 'V1.p' }, { a: 'AVR1.gnd', b: 'V1.n' })
  const avr = board(p)
  const ref = execFileSync(process.argv[2], [path + '.elf'], { encoding: 'utf8' })
  const [, rising] = ref.match(/(\d+) =avr.portd.pin7 1/)
  const [, tx, byte] = ref.match(/(\d+) 8>avr.uart0.out (\d+)/)
  avr.advance(50000)
  const frame = avr.state()
  const edge = frame.trace.find((e) => e.pin === 'pd7' && e.value === 1)
  console.log(name, 'PD7 ↑', edge, 'UART', frame.serial, frame.transmitted, 'simavr', rising, tx, byte)
  assert.equal(frame.serial, String.fromCharCode(Number(byte)))
  assert(Math.abs(edge.cycle - Number(rising)) <= 4)
  assert(Math.abs(frame.transmitted - Number(tx)) <= 4)
  const address = execFileSync('avr-nm', [path + '.elf'], { encoding: 'utf8' }).match(
    /([0-9a-f]+) T __vector_11/,
  )[1]
  const location = execFileSync('avr-addr2line', ['-e', path + '.elf', '0x' + address], { encoding: 'utf8' })
  console.log('PC', address, location.trim())
  assert.match(location, /thermostat.c:\d+/)
  const debug = board(p)
  assert(debug.advance(50000, parseInt(address, 16)))
  assert.equal(debug.state().pc, parseInt(address, 16))
  const before = debug.state()
  debug.advance(1)
  const after = debug.state()
  assert(after.pc > before.pc && after.cycles > before.cycles)
  assert.equal(after.sram.length, 2048)
}
