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
