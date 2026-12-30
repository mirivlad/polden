import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { yosys2digitaljs } from 'yosys2digitaljs/core'
import { Vector3vl } from '3vl'
const { HeadlessCircuit } = createRequire(import.meta.url)('digitaljs')

const network = yosys2digitaljs(JSON.parse(readFileSync(process.argv[2])), {})
const ports = Object.fromEntries(
  Object.entries(network.devices)
    .filter(([, d]) => ['Input', 'Output'].includes(d.type))
    .map(([id, d]) => [d.net, id]),
)
const circuit = new HeadlessCircuit(network)
const project = JSON.parse(readFileSync('../../Examples/hdl.psim'))
assert.equal(project.components[0].hdl.source, readFileSync('counter.v', 'utf8'))
const { frequency, start } = project.components.find((c) => c.model === 'CLK').params
const inputs = [[0, 0, 1]]
const changes = [...project.recording.actions]
for (let i = 0; i < 24; i++) {
  changes.push(
    { id: 'CLK1', time: start + i / frequency, value: 1 },
    { id: 'CLK1', time: (i + 1) / frequency, value: 0 },
  )
}
for (const { id, value } of changes.sort((a, b) => a.time - b.time)) {
  const next = [...inputs.at(-1)]
  next[['CLK1', 'BTN1', 'IN1'].indexOf(id)] = value
  inputs.push(next)
}
const behavior = execFileSync(process.argv[3], [], {
  input: inputs.map((row) => row.join(' ')).join('\n') + '\n',
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .map(Number)
assert.equal(behavior.length, inputs.length)
let expected = 0,
  resetSeen = false
for (const [i, [clk, rst, en]] of inputs.entries()) {
  for (const [name, level] of Object.entries({ clk, rst, en }))
    circuit.setInput(ports[name], Vector3vl.fromNumber(level, 1))
  let steps = 0
  while (circuit.hasPendingEvents) {
    assert(++steps <= 32, 'DigitalJS did not settle')
    circuit.updateGatesNext()
  }
  const q = circuit.getOutput(ports.q).toBin()
  if (clk && rst) resetSeen = true
  if (!resetSeen) {
    assert.equal(q, 'xxxx')
    continue
  }
  if (clk && !inputs[i - 1][0]) expected = rst ? 0 : (expected + en) & 15
  assert.equal(behavior[i], expected, 'Verilator step ' + i)
  assert.equal(q, expected.toString(2).padStart(4, '0'), 'DigitalJS step ' + i)
}
console.log('Verilator and Yosys → DigitalJS agree after synchronous reset, including hold and wrap')
