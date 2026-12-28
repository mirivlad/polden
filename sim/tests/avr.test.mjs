import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { open, serialize, verified } from '../dist/project.js'
import { board } from '../dist/avr.js'
import { intelHex } from '../dist/firmware.js'
import { harmonics } from '../dist/measure.js'

test('Intel HEX rejects checksum errors, overlap, missing EOF and addresses beyond flash', () => {
  const eof = ':00000001FF'
  const reset = ':0200000000C03E'
  assert.deepEqual([...intelHex([reset, eof].join('\r\n'))], [0, 192])
  for (const lines of [
    [reset, reset, eof],
    [reset],
    [':0200000000C03D', eof],
    [':020000040001F9', reset, eof],
    [reset, eof, reset],
    [':0280000000C0BE', eof],
  ]) {
    assert.throws(() => intelHex(lines.join('\n')))
  }
})

test('AVR follows GPIO nets, not part names or screen coordinates', async () => {
  const p = await open(await readFile('dist/Examples/avr-lcd.psim'))
  const run = (p) => {
    const d = board(p)
    d.advance(1100000)
    return d.state().screens[0].lines.map((s) => s.trim())
  }
  assert.deepEqual(run(p), ['TEMP: 24.5 C', 'HEATER: OFF'])
  const invalid = JSON.parse(serialize(p))
  invalid.resources[0].sha256 = '0'.repeat(64)
  await assert.rejects(verified(invalid), /SHA-256/)
  for (const pin of ['rw', 'd4', 'd5', 'd6', 'd7', 'rs', 'e']) {
    const copy = structuredClone(p)
    copy.wires = copy.wires.filter((w) => w.b !== 'LCD1.' + pin)
    assert.deepEqual(run(copy), ['', ''])
  }
  const d4 = p.wires.find((w) => w.b === 'LCD1.d4'),
    d5 = p.wires.find((w) => w.b === 'LCD1.d5')
  ;[d4.a, d5.a] = [d5.a, d4.a]
  assert.notDeepEqual(run(p), ['TEMP: 24.5 C', 'HEATER: OFF'])
})
test('THD uses complete periods and separates the fundamental', () => {
  const x = Float64Array.from({ length: 5001 }, (_, i) => i / 1e6)
  const y = x.map((t) => 2 * Math.sin(2000 * Math.PI * t) + 0.04 * Math.sin(4000 * Math.PI * t))
  const result = harmonics(x, y, 1000)
  assert(Math.abs(result.thd - 2) < 0.001)
  assert(Math.abs(result.amplitude - 2) < 0.001)
  assert.equal(harmonics(x, y, 10), undefined)
})
