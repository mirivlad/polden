import type { Component } from './project'

export const busGates = ['DEC138', 'NAND4', 'AND', 'OR', 'XOR', 'NOT', 'IN']
const decoderInputs = ['a', 'b', 'c', 'g1', 'g2a', 'g2b']

// Each bit is the level at one address. Compute 32 addresses in parallel.
// A low output is asserted. Disabled 138 outputs are high.
function line138(y: number, a: number, b: number, c: number, g1: number, g2a: number, g2b: number) {
  return ~((y & 1 ? a : ~a) & (y & 2 ? b : ~b) & (y & 4 ? c : ~c) & g1 & ~g2a & ~g2b)
}
export function decode138(a: number, b: number, c: number, g1: number, g2a: number, g2b: number) {
  for (let i = 0; i < 8; i++) if (!(line138(i, a, b, c, g1, g2a, g2b) & 1)) return i
  return -1
}

type Node = { name: string; at: number; bits: number }
type Gate = {
  part: Component
  role: string
  inputs: string[]
  delays: number[]
  evaluate: (a: Node[]) => number
}
type Cycle = 'fetch' | 'read' | 'write' | 'in' | 'out' | 'ack' | 'refresh'
const patterns = [0xaaaaaaaa, 0xcccccccc, 0xf0f0f0f0, 0xff00ff00, 0xffff0000]

export function busLogic(
  cpu: Component,
  components: Component[],
  hz: number,
  net: (c: Component, k: string) => string,
  high: string,
  low: string,
  unique: (c: Component, k: string) => void,
  fail: (c: Component, msg: string) => void,
) {
  const nodes = new Map<string, Node>()
  const gates = new Map<string, Gate>()
  const order: (() => void)[] = []
  const stack = new Set<string>()
  function input(wire: string, name: string, at: number, bits = 0) {
    const node = { name, at, bits }
    nodes.set(wire, node)
    return node
  }
  input(high, 'VCC', -Infinity, -1)
  input(low, 'GND', -Infinity)
  const r = cpu.part!.ratings
  const address = Array.from({ length: 16 }, (_, i) =>
    input(net(cpu, 'a' + i), cpu.id + '.A' + i, r.addressNs ?? NaN, patterns[i]),
  )
  const half = 5e8 / hz
  const ctrl = (k: string, delay?: number) => input(net(cpu, k), cpu.id + '.' + k.toUpperCase(), delay ?? NaN)
  const mreq = ctrl('mreq', half + (r.mreqNs ?? NaN)),
    rd = ctrl('rd', half + (r.readNs ?? NaN))
  const iorq = ctrl('iorq'),
    wr = ctrl('wr'),
    m1 = ctrl('m1'),
    rfsh = ctrl('rfsh')
  for (const part of components) {
    const ratings = part.part?.ratings
    const delay = ratings ? Math.max(ratings.riseNs ?? NaN, ratings.fallNs ?? NaN) : part.params.delay * 1e9
    function gate(
      role: string,
      inputs: string[],
      evaluate: Gate['evaluate'],
      delays = inputs.map(() => delay),
    ) {
      unique(part, role)
      gates.set(net(part, role), { part, role, inputs, delays, evaluate })
    }
    switch (part.model) {
      case 'IN':
        unique(part, 'd')
        input(net(part, 'd'), part.id + '.D', -Infinity, part.params.level ? -1 : 0)
        break
      case 'DEC138':
        for (let i = 0; i < 8; i++)
          gate(
            'y' + i,
            decoderInputs,
            (s) => line138(i, s[0].bits, s[1].bits, s[2].bits, s[3].bits, s[4].bits, s[5].bits),
            decoderInputs.map((_, k) => (k < 3 ? ratings!.selectNs : ratings!.enableNs) ?? NaN),
          )
        break
      case 'NAND4':
        for (let i = 1; i <= 4; i++) gate('y' + i, ['a' + i, 'b' + i], (s) => ~(s[0].bits & s[1].bits))
        break
      case 'NOT':
        gate('b', ['a'], (s) => ~s[0].bits)
        break
      case 'AND':
        gate('y', ['a', 'b'], (s) => s[0].bits & s[1].bits)
        break
      case 'OR':
        gate('y', ['a', 'b'], (s) => s[0].bits | s[1].bits)
        break
      case 'XOR':
        gate('y', ['a', 'b'], (s) => s[0].bits ^ s[1].bits)
        break
    }
  }
  const invalid = { name: '?', at: NaN, bits: -1 }
  function resolve(c: Component, role: string): Node {
    const wire = net(c, role)
    const existing = nodes.get(wire)
    if (existing) return existing
    const gate = gates.get(wire)
    if (!gate) {
      fail(c, (role === 'cs' ? '/CE' : role.toUpperCase()) + ' · нет источника сигнала на входе')
      return invalid
    }
    const name = gate.part.id + '.' + gate.role.toUpperCase()
    if (stack.has(wire)) {
      fail(c, 'комбинационный цикл через ' + name + ' и ' + role.toUpperCase())
      return invalid
    }
    stack.add(wire)
    const sources = gate.inputs.map((key) => resolve(gate.part, key))
    stack.delete(wire)
    const at = Math.max(...sources.map((s, i) => (s.at === -Infinity ? -Infinity : s.at + gate.delays[i])))
    const result = input(wire, name, at)
    order.push(() => {
      result.bits = gate.evaluate(sources)
    })
    return result
  }
  function evaluate(base: number, cycle: Cycle) {
    for (let i = 5; i < 16; i++) address[i].bits = -((base >> i) & 1)
    const io = cycle === 'in' || cycle === 'out' || cycle === 'ack'
    mreq.bits = io ? -1 : 0
    iorq.bits = io ? 0 : -1
    rd.bits = cycle === 'read' || cycle === 'fetch' || cycle === 'in' ? 0 : -1
    wr.bits = cycle === 'write' || cycle === 'out' ? 0 : -1
    m1.bits = cycle === 'fetch' || cycle === 'ack' ? 0 : -1
    rfsh.bits = cycle === 'refresh' ? 0 : -1
    for (const step of order) step()
  }
  // Only replay the combinational gates already resolved for chip selection.
  // Leave the low five address patterns intact, selecting one of the 32 bits.
  function probes() {
    const outputs = [...nodes].filter(([wire]) => gates.has(wire))
    function sample(pins: number) {
      for (let i = 5; i < 16; i++) address[i].bits = -((pins >>> i) & 1)
      m1.bits = ((pins >>> 24) & 1) - 1
      mreq.bits = ((pins >>> 25) & 1) - 1
      iorq.bits = ((pins >>> 26) & 1) - 1
      rd.bits = ((pins >>> 27) & 1) - 1
      wr.bits = ((pins >>> 28) & 1) - 1
      rfsh.bits = ((pins >>> 30) & 1) - 1
      for (const step of order) step()
    }
    return { outputs, sample }
  }
  return { resolve, evaluate, probes }
}
