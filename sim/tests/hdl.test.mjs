import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { counterSource, synthesize } from '../dist/hdl.js'
import { open, serialize, check } from '../dist/project.js'
import { compile } from '../dist/circuit.js'

test('all 4-bit values and constants, enable polarity and synchronous reset', () => {
  for (const op of ['+', '-', '^'])
    for (let k = 0; k < 16; k++)
      for (const active of [0, 1]) {
        const source = counterSource
          .replace("q + 4'd1", 'q ' + op + " 4'd" + k)
          .replace("4'd0", "4'd9")
          .replace('(en)', active ? '(en)' : '(!en)')
        const { gates, d } = synthesize(source)
        for (let n = 0; n < 64; n++) {
          const rst = n & 1,
            en = (n >> 1) & 1,
            q = n >> 2
          const w = [rst, en, q & 1, (q >> 1) & 1, (q >> 2) & 1, q >> 3]
          for (const [kind, a, b] of gates) {
            w.push({ and: w[a] & w[b], or: w[a] | w[b], xor: w[a] ^ w[b], inverter: 1 - w[a] }[kind])
          }
          const result = d.reduce((v, pin, i) => v | (w[pin] << i), 0)
          const next = op === '+' ? q + k : op === '-' ? q - k : q ^ k
          assert.equal(result, rst ? 9 : en === active ? next & 15 : q)
        }
      }
})

test('HDL snapshot is data, rejects stale or altered netlists and unsupported code', async () => {
  const p = await open(await readFile('dist/Examples/hdl.psim'))
  assert.equal(p.components[0].hdl.source, counterSource)
  assert.equal(JSON.parse(serialize(p)).schemaVersion, 12)
  compile(p)
  for (const damage of [
    (m) => (m.source += ' $finish;'),
    (m) => (m.source = m.source.replace('posedge', 'negedge')),
    (m) => (m.source = m.source.replace(' + ', ' - ')),
    (m) => (m.gates[0][1] = 56),
    (m) => m.gates.push(['and', 1, 3]),
    (m) => (m.synthesis = 'other'),
    (m) => m.d.reverse(),
  ]) {
    const changed = structuredClone(p)
    damage(changed.components[0].hdl)
    assert.throws(() => check(changed))
  }
})

test('VHDL-2008 and Verilog generate equivalent circuits, including low enable and rollover', async () => {
  const vhdl = await readFile('experiments/hdl/counter.vhd', 'utf8')
  for (const [op, code] of [
    ['+', '+'],
    ['-', '-'],
    ['xor', '^'],
  ]) {
    for (const n of [0, 1, 7, 15]) {
      const literal = '"' + n.toString(2).padStart(4, '0') + '"'
      const v = synthesize(
        counterSource
          .replace("q + 4'd1", 'q ' + code + " 4'd" + n)
          .replace("4'd0", "4'd9")
          .replace('(en)', '(!en)'),
      )
      const h = synthesize(
        vhdl
          .replace('q + "0001"', 'q ' + op + ' ' + literal)
          .replace('q <= "0000"', 'q <= "1001"')
          .replace("en = '1'", "en = '0'"),
      )
      assert.deepEqual(h.gates, v.gates)
      assert.deepEqual(h.d, v.d)
      assert.equal(h.synthesis, 'polden-vhdl-1')
    }
  }
  const p = await open(await readFile('dist/Examples/vhdl.psim'))
  const serialized = JSON.parse(serialize(p))
  assert.equal(serialized.schemaVersion, 13)
  assert.equal(serialized.components[0].hdl.source, vhdl)
  assert.throws(() => check({ ...serialized, schemaVersion: 12 }))
  for (const bad of [
    vhdl.replace('rising_edge', 'falling_edge'),
    vhdl.replace('rtl of counter', 'rtl of other'),
    vhdl + 'process begin wait; end process;',
    vhdl.replace('0001', '001'),
    vhdl.replace("en = '1'", "en = 'X'"),
    vhdl.replace('q +', 'q *'),
  ])
    assert.throws(() => synthesize(bad))
  for (const change of [
    (m) => (m.origin.file = 'wrong.v'),
    (m) => (m.origin.license = ' '),
    (m) => (m.synthesis = 'polden-verilog-1'),
    (m) => m.d.reverse(),
    (m) => (m.origin.file = '../unsafe.vhdl'),
  ]) {
    const bad = structuredClone(p)
    change(bad.components[0].hdl)
    assert.throws(() => check(bad))
  }
})
