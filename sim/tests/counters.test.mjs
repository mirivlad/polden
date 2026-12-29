import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { open, serialize, pinPositions } from '../dist/project.js'
import { erc } from '../dist/circuit.js'
import { computer } from '../dist/z80.js'
import { stockParts, binding, offsets, matches, samePinout } from '../dist/parts.js'

const code = await build({ entryPoints: ['../components/ttl.ts'], bundle: true, format: 'esm', write: false })
const { count, mux153, nand8, Z } = await import(
  'data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].contents).toString('base64')
)
const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const part = (name) => stockParts.find((p) => p.marking === name)
const labels = (p, at) => p.labels.find((l) => l.at === at)
const parallel = { d0: 1, d1: 0, d2: 1, d3: 0, load: 1 }
function add(p, id, name, nets) {
  const item = part(name)
  const c = {
    id,
    model: binding[item.behavior.kind],
    x: 600,
    y: 450,
    turn: 0,
    params: {},
    part: item,
    offsets: offsets(item),
  }
  p.components.push(c)
  for (const { key, x, y } of pinPositions(c, p)) {
    const text = { vcc: 'VCC', gnd: 'GND', ...nets }[key.split('.')[1]]
    if (text) p.labels.push({ id: 'L' + p.labels.length, at: key, x, y, text })
  }
  return c
}
async function board() {
  const p = await open(await readFile('dist/Examples/z80-chips.psim'))
  p.components.find((c) => c.model === 'ZGEN').params.frequency = 14e6
  labels(p, 'ZGEN1.clk').text = 'F14'
  return p
}
test('DIP pin types and delays belong to the exact marking', () => {
  assert.equal(new Set(stockParts.map((p) => p.marking)).size, stockParts.length)
  const c = part('К555ИЕ5')
  assert.deepEqual(
    [c.behavior.ports.vcc, c.behavior.ports.gnd, c.behavior.ports.cka, c.behavior.ports.ckb],
    [5, 10, 14, 1],
  )
  assert.deepEqual(
    c.package.pins.filter((p) => p.direction === 'nc').map((p) => p.number),
    [4, 6, 7, 13],
  )
  assert(samePinout(c, part('SN74LS93N')))
  assert(!samePinout(c, part('КР1533ИЕ10')))
  assert(matches(c, 'k555ie5', 5, 70, 4, 4))
  assert(!matches(c, 'ИЕ5', 4.6, 70, 4, 4))
  assert(matches(part('КР1533ИЕ5'), 'IE5', 4.6, 70, 4, 4))
  assert(!matches(part('К155ИЕ5'), 'IE5', 5, 70, 4, 4))
  assert(matches(part('К555КП11А'), 'K555KP11A', 5, 24, 10, 4))
  assert(!matches(part('К555КП11А'), 'K555KP11A', 5, 21, 10, 4))
  assert.equal(part('К555ИЕ7').behavior.ports.up, 5)
  assert.equal(part('К555ИЕ7').behavior.ports.co, 12)
  assert.equal(part('КР1533ИЕ10').behavior.ports.rco, 15)
})
test('all counter states, polarities, parallel load, asynchronous reset, enable and wrap', () => {
  function step(kind, q, prev, pins) {
    return count(kind, q, prev, (k) => pins[k]).next
  }
  for (let q = 0; q < 16; q++) {
    const a = { cka: 0, ckb: 0, r1: 0, r2: 1 }
    assert.equal(step('count93', q, 1, a), q ^ 1)
    assert.equal(step('count93', q, 2, a), (q + 2) & 15)
    assert.equal(step('count93', q, 0, { ...a, cka: 1 }), q)
    assert.equal(step('count93', q, 3, { ...a, r1: 1 }), 0)
    const b = { ...parallel, up: 1, down: 1, reset: 0 }
    assert.equal(step('count193', q, 2, b), (q + 1) & 15)
    assert.equal(step('count193', q, 1, b), (q - 1) & 15)
    assert.equal(step('count193', q, 3, { ...b, load: 0 }), 5)
    assert.equal(step('count193', q, 3, { ...b, load: 0, reset: 1 }), 0)
    assert.throws(() => step('count193', q, 3, { ...b, up: 0, down: 0 }), /UP/)
    const c = { ...parallel, clr: 1, enp: 1, ent: 1, clk: 1 }
    assert.equal(step('count161', q, 0, c), (q + 1) & 15)
    assert.equal(step('count161', q, 0, { ...c, enp: 0 }), q)
    assert.equal(step('count161', q, 0, { ...c, ent: 0 }), q)
    assert.equal(step('count161', q, 1, { ...c, load: 0 }), q)
    assert.equal(step('count161', q, 0, { ...c, load: 0 }), 5)
    assert.equal(step('count161', q, 1, { ...c, clr: 0 }), 0)
  }
})
test('153 ignores unselected inputs, disabled output low, 8-input NAND', () => {
  for (let i = 0; i < 4; i++) {
    const inputs = [Z, Z, Z, Z]
    inputs[i] = 1
    assert.equal(mux153(0, i & 1, i >> 1, ...inputs), 1)
    assert.equal(mux153(1, i & 1, i >> 1, ...inputs), 0)
  }
  assert.equal(mux153(0, Z, 1, 1, 1, 1, 1), Z)
  for (let x = 0; x < 256; x++)
    assert.equal(nand8(...Array.from({ length: 8 }, (_, i) => (x >> i) & 1)), Number(x !== 255))
})
test('Z80 clock is derived from the wired divider after replacement and project reload', async () => {
  for (const name of ['К155ИЕ5', 'К555ИЕ5', 'КР1533ИЕ5', 'SN74LS93N']) {
    const p = await board()
    const c = add(p, 'DD2', name, { cka: 'F14', q0: 'F7', ckb: 'F7', q1: 'CLK', r1: 'GND', r2: 'GND' })
    const m = computer(await open(Buffer.from(serialize(p))), wasm)
    assert.equal(m.hz, 3.5e6)
    m.advance(800)
    assert.match(m.state().map.join(' '), /÷ 4/)
    c.part = part('К555ИЕ5')
    labels(p, 'DD2.ckb').text = 'F14'
    assert.throws(() => computer(p, wasm), /M1 .*запас -67\.7 нс/)
    p.components.find((c) => c.model === 'ZGEN').params.frequency = 6e6
    assert.equal(computer(p, wasm).hz, 3e6)
    labels(p, 'DD2.r1').text = labels(p, 'DD2.r2').text = 'VCC'
    assert(erc(p).some((e) => e.message.includes('Нет фронтов')))
  }
})
test('two actual counter packages, carry, zero enable and floating lines', async () => {
  const p = await board()
  const load = { load: 'VCC', d0: 'GND', d1: 'GND', d2: 'GND', d3: 'GND' }
  add(p, 'DD2', 'К555ИЕ7', { ...load, up: 'F14', down: 'VCC', reset: 'GND', co: 'CARRY' })
  add(p, 'DD3', 'К555ИЕ10', { ...load, clk: 'CARRY', clr: 'VCC', enp: 'VCC', ent: 'VCC', q0: 'CLK' })
  assert.equal(computer(p, wasm).hz, 14e6 / 32)
  labels(p, 'DD3.enp').text = 'GND'
  assert.throws(() => computer(p, wasm), /Нет фронтов/)
  labels(p, 'DD3.enp').text = 'FLOATING'
  assert.throws(() => computer(p, wasm), /ENP/)
})
test('logic analyzer reads the actual bus without advancing it; block boundaries preserve divider phase', async () => {
  const p = await open(await readFile('dist/Examples/z80-clock.psim'))
  const m = computer(p, wasm)
  const read = () => m.state(0x8000, true).waveform
  const samples = (id) => read().channels.find((c) => c.id === id).values
  assert.equal(m.state().waveform, undefined)
  assert.equal(samples('D')[0], 0x31)
  assert.equal(samples('DD1.Y0')[0], 0)
  assert.equal(samples('DD1.Y1')[0], 1)
  m.advance(1)
  assert.equal(samples('DD1.Y0').at(-1), 1)
  assert.equal(samples('DD1.Y1').at(-1), 1)
  assert.equal(samples('M1')[0], 0)
  assert.equal(samples('A')[0], 0)
  m.advance(1)
  assert.equal(samples('RFSH').at(-1), 0)
  assert.equal(samples('D').at(-1), -1)
  assert.equal(samples('D0').at(-1), -1)
  for (const size of [13, 271, 1, 10006]) m.advance(size)
  const f = read()
  assert.deepEqual(read(), f)
  const other = computer(p, wasm)
  other.advance(2 + 13 + 271 + 1 + 10006)
  assert.deepEqual(f, other.state(0x8000, true).waveform)
  assert.deepEqual(samples('CLK'), samples('DD2.Q1'))
  for (const [id, hz] of [
    ['ZGEN1.CLK', 14e6],
    ['DD2.Q0', 7e6],
    ['CLK', 3.5e6],
  ]) {
    const data = samples(id)
    const edges = Array.from(data.keys()).filter((i) => data[i] === 1 && data[i - 1] === 0)
    assert(edges.length > 1)
    for (let i = 1; i < edges.length; i++)
      assert.equal(Math.round(1 / ((edges[i] - edges[i - 1]) * f.step)), hz)
  }
  m.advance(1)
  assert.equal(read().end, f.end + 8)
  for (const c of f.channels) assert.deepEqual(samples(c.id).subarray(0, -8), c.values.subarray(8))
})
