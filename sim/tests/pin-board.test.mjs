import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { decode138 } from '../dist/pin-board.js'
import { open, serialize, check, blank } from '../dist/project.js'
import { computer } from '../dist/z80.js'
import { erc } from '../dist/circuit.js'
import { stockParts, offsets, samePinout, matches, validatePart } from '../dist/parts.js'

const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const board = async () => open(await readFile('dist/Examples/z80-chips.psim'))
const net = (p, key) => p.labels.find((l) => l.at === key)
const device = (p, id) => p.components.find((c) => c.id === id)
const errors = (p) =>
  erc(p)
    .filter((i) => i.code === 'error')
    .map((i) => i.message)
const run = (p) => computer(check(p), wasm)

test('138 truth table including all disabled inputs; DIP pin maps independent from model order', async () => {
  for (let enable = 0; enable < 8; enable++)
    for (let select = 0; select < 8; select++) {
      const bit = (n, k) => (n >> k) & 1
      assert.equal(
        decode138(
          bit(select, 0),
          bit(select, 1),
          bit(select, 2),
          bit(enable, 0),
          bit(enable, 1),
          bit(enable, 2),
        ),
        enable === 1 ? select : -1,
      )
    }
  const p = await board()
  for (const [id, pins] of [
    [
      'CPU1',
      'a11 a12 a13 a14 a15 clk d4 d3 d5 d6 vcc d2 d7 d0 d1 int nmi halt mreq iorq rd wr busack wait busreq reset m1 rfsh gnd a0 a1 a2 a3 a4 a5 a6 a7 a8 a9 a10',
    ],
    ['DD1', 'a b c g2a g2b g1 y7 gnd y6 y5 y4 y3 y2 y1 y0 vcc'],
  ]) {
    const d = device(p, id)
    assert.deepEqual(
      Object.entries(d.part.behavior.ports)
        .sort((a, b) => a[1] - b[1])
        .map(([k]) => k)
        .join(' '),
      pins,
    )
    d.turn = 3
    d.part.package.pins.reverse()
  }
  assert.equal(JSON.parse(serialize(p)).schemaVersion, 8)
  assert.throws(() => check({ ...p, schemaVersion: 7 }))
  assert.equal(JSON.parse(serialize(blank())).schemaVersion, 1)
  const legacy = await open(await readFile('Examples/z80-memory.psim'))
  assert.equal(JSON.parse(serialize(legacy)).schemaVersion, 7)
  const machine = run(await open(Buffer.from(serialize(p))))
  machine.advance(3000)
  assert.match(machine.state().terminals[0].lines[0], /POLDEN/)
})
test('real nets drive chip selection, even with A15 on B and swapped enable inputs', async () => {
  const p = await board()
  net(p, 'DD1.a').text = 'GND'
  net(p, 'DD1.b').text = 'A15'
  net(p, 'DD1.g2b').text = 'MREQ'
  net(p, 'DD1.g2a').text = 'GND'
  assert.throws(() => run(p), /Y1/)
  net(p, 'DD1.y1').at = 'DD1.y2'
  assert.deepEqual(errors(p), [])
  const m = run(p)
  assert(m.state().map.some((line) => line.includes('RAM1 ← DD1.Y2')))
  m.advance(8000)
  m.key('ZIO1', 43)
  assert(m.advance(10000, 0x38))
  m.advance(8000)
  const s = m.state()
  assert.deepEqual([...s.memory.slice(32768, 32770)], [1, 43])
  assert.match(s.terminals[0].lines.join(''), /> 01/)
  assert(s.trace.some((t) => t.kind === 'INT'))
  assert.equal(s.warning, '')
})
test('ERC and power reject broken wiring, invalid reset and competing bus drivers; repaired project boots', async () => {
  const p = await board()
  for (const [key, value, reason] of [
    ['CPU1.wait', 'GND', /WAIT/],
    ['CPU1.busreq', 'GND', /BUSREQ/],
    ['CPU1.nmi', 'GND', /NMI/],
    ['CPU1.clk', 'CLK2', /CLK/],
    ['CPU1.reset', 'VCC', /RESET/],
    ['CPU1.int', 'FREE', /INT/],
    ['CPU1.d2', 'D3', /замыкание/],
    ['CPU1.a0', 'FREE', /A0/],
    ['DD1.g1', 'GND', /CE/],
    ['DD1.g2a', 'GND', /MREQ/],
    ['DD1.a', 'A14', /A15/],
    ['ROM1.vcc', 'BAD', /питания/],
    ['DD1.gnd', 'BAD', /общий/],
    ['ROM1.oe', 'WR', /OE/],
    ['RAM1.cs', 'ROM_CS', /конфликт/],
    ['RAM1.we', 'RD', /WE/],
    ['ROM1.we', 'WR', /WE/],
    ['ZIO1.iorq', 'MREQ', /IORQ/],
    ['ZIO1.m1', 'FREE', /M1/],
    ['ZIO1.d7', 'D6', /D7/],
  ]) {
    const label = net(p, key),
      before = label.text
    label.text = value
    assert.match(errors(p).join(), reason, key)
    assert.throws(() => run(p), undefined, key)
    label.text = before
  }
  const clock = device(p, 'ZGEN1')
  clock.params.resetCycles = 2
  assert.throws(() => run(p), /RESET/)
  clock.params.resetCycles = 3
  device(p, 'V1').params.value = 6
  assert.throws(() => run(p), /питание/)
  device(p, 'V1').params.value = 5
  const m = run(p)
  assert.equal(m.state().cycles, 4)
  m.advance(4000)
  assert.match(m.state().terminals[0].lines.join(''), /POLDEN/)
})
test('M1 critical path changes with clock and decoder latency, missing data stays unknown', async () => {
  const p = await board(),
    clk = device(p, 'ZGEN1')
  assert.match(run(p).state().map.join(), /468\.0 нс/)
  clk.params.frequency = 8000001
  assert.throws(() => run(p), /частота/)
  clk.params.frequency = 8000000
  assert.throws(() => run(p), /ROM1.*\/CE.*-94\.5 нс/)
  const fast = stockParts.find((q) => q.behavior.kind === 'eprom32x8')
  Object.assign(device(p, 'ROM1'), { part: structuredClone(fast), offsets: offsets(fast) })
  net(p, 'ROM1.we').at = 'ROM1.vpp'
  assert.match(run(p).state().map.join(), /10\.5 нс/)
  device(p, 'DD1').part.ratings.enableNs = 55
  assert.throws(() => run(p), /запас/)
  clk.params.frequency = 2000000
  assert.deepEqual(errors(p), [])
  delete device(p, 'DD1').part.ratings.enableNs
  assert(erc(p).some((i) => i.code === 'limit' && i.message.includes('не хватает данных')))
})

test('decoder replacement keeps physical roles, checks address and data drive limits', async () => {
  const p = await board()
  const dd = device(p, 'DD1'),
    cpu = device(p, 'CPU1')
  const id7 = stockParts.find((part) => part.marking === 'КР1533ИД7')
  assert(matches(id7, 'KR1533ID7', 5, 28, 6, 8))
  assert(!matches(id7, '', 5, 27, 6, 8))
  assert(samePinout(dd.part, id7))
  const swapped = structuredClone(id7)
  Object.assign(swapped.behavior.ports, { a: 2, b: 1 })
  assert(!samePinout(dd.part, validatePart(swapped)))
  dd.part = structuredClone(id7)
  assert.match(run(p).state().map.join(), /483\.0 нс/)
  dd.part.ratings.highInV = 3
  assert.match(errors(p).join(), /CPU1.a15 и DD1.a/)
  delete dd.part.ratings.highInV
  cpu.part.ratings.outputMa = 0.1
  assert.match(errors(p).join(), /перегрузка CPU1.a15/)
  delete cpu.part.ratings.outputMa
  device(p, 'RAM1').part.ratings.highOutV = 2
  assert.match(errors(p).join(), /RAM1.d0 и CPU1.d0/)
})

function addLogic(p, id, mark, connections) {
  const part = structuredClone(stockParts.find((c) => c.marking.startsWith(mark)))
  const model = part.behavior.kind === 'decoder138' ? 'DEC138' : 'NAND4'
  p.components.push({ id, model, part, offsets: offsets(part), turn: 0, x: 0, y: 0, params: {} })
  for (const [role, text] of Object.entries({ vcc: 'VCC', gnd: 'GND', ...connections })) {
    p.labels.push({ id: 'L' + p.labels.length, text, at: id + '.' + role, x: 0, y: 0 })
  }
}
function bootAndType(p) {
  const m = run(p)
  m.advance(8000)
  m.key('ZIO1', 43)
  m.advance(8000)
  const s = m.state()
  assert.match(s.terminals[0].lines.join(''), /> 01/)
  assert.deepEqual([...s.memory.slice(32768, 32770)], [1, 43])
  assert.equal(s.warning, '')
  return s
}
test('cascaded decoders route separate 16 KiB regions by A14 and accumulate enable delays', async () => {
  const p = await board()
  net(p, 'DD1.y1').text = 'UPPER'
  addLogic(p, 'DD2', 'КР1533ИД7', {
    a: 'A14',
    b: 'GND',
    c: 'GND',
    g1: 'VCC',
    g2a: 'UPPER',
    g2b: 'GND',
    y0: 'RAM_CS',
    y1: 'STACK',
  })
  const ram = structuredClone(device(p, 'RAM1'))
  ram.id = 'RAM2'
  p.components.push(ram)
  for (const l of [...p.labels].filter((l) => l.at.startsWith('RAM1.'))) {
    p.labels.push({
      ...l,
      id: 'L' + p.labels.length,
      at: l.at.replace('RAM1', 'RAM2'),
      text: l.text === 'RAM_CS' ? 'STACK' : l.text,
    })
  }
  assert.deepEqual(errors(p), [])
  const s = bootAndType(await open(Buffer.from(serialize(p))))
  assert.match(s.map.join(), /8000–BFFF  RAM1 ← DD2.Y0/)
  assert.match(s.map.join(), /C000–FFFF  RAM2 ← DD2.Y1/)
  assert.match(s.map.join(), /RAM1 .*536.0 нс/)
  assert(s.trace.some((t) => t.target === 'RAM2' && t.kind === 'WR'))
  device(p, 'ZGEN1').params.frequency = 8000000
  assert.match(errors(p).join(), /RAM2.*-26.5 нс/)
  device(p, 'ZGEN1').params.frequency = 2000000
  net(p, 'DD2.g2a').text = 'GND'
  assert.match(errors(p).join(), /конфликт драйверов D.*0000h/)
  net(p, 'DD2.g2a').text = 'UPPER'
  bootAndType(p)
})
test('one NAND package replaces both decoders and reports wiring faults before reset', async () => {
  const p = await board()
  p.components = p.components.filter((c) => c.id !== 'DD1')
  p.labels = p.labels.filter((l) => !l.at.startsWith('DD1.'))
  addLogic(p, 'DD5', 'К155ЛА3', {
    a1: 'MREQ',
    b1: 'MREQ',
    y1: 'REQ',
    a2: 'A15',
    b2: 'A15',
    y2: 'LOWER',
    a3: 'REQ',
    b3: 'LOWER',
    y3: 'ROM_CS',
    a4: 'REQ',
    b4: 'A15',
    y4: 'RAM_CS',
  })
  assert.deepEqual(errors(p), [])
  const s = bootAndType(p)
  assert.match(s.map.join(), /ROM1 ← DD5.Y3/)
  assert.match(s.map.join(), /ROM1 .*466.0 нс/)
  for (const [k, val, re] of [
    ['a1', 'ROM_CS', /цикл/i],
    ['b4', 'X', /DD5.*B4/i],
    ['y3', 'RAM_CS', /замыкание|активных выхода/],
  ]) {
    const label = net(p, 'DD5.' + k),
      old = label.text
    label.text = val
    assert.match(errors(p).join(), re)
    label.text = old
  }
  bootAndType(p)
})
test('discrete inverter and OR gates decode active-low memory selects', async () => {
  const p = await board()
  p.components = p.components.filter((c) => c.id !== 'DD1')
  p.labels = p.labels.filter((l) => !l.at.startsWith('DD1.'))
  function gate(id, model, pins) {
    p.components.push({ id, model, turn: 0, x: 0, y: 0, params: { delay: 1e-8 } })
    for (const [role, text] of Object.entries(pins))
      p.labels.push({ id: 'L' + p.labels.length, text, at: id + '.' + role, x: 0, y: 0 })
  }
  gate('N1', 'NOT', { a: 'A15', b: 'LOWER' })
  gate('G1', 'OR', { a: 'MREQ', b: 'A15', y: 'ROM_CS' })
  gate('G2', 'OR', { a: 'MREQ', b: 'LOWER', y: 'RAM_CS' })
  assert.deepEqual(errors(p), [])
  bootAndType(p)
})

test('Zilog PDIP speed grades keep pin numbers and check the CPU limit separately from memory', async () => {
  for (const [mhz, timing] of [
    [6, [90, 70, 80, 30]],
    [8, [80, 60, 70, 30]],
    [10, [65, 55, 65, 25]],
    [20, [57, 40, 40, 12]],
  ]) {
    const p = await board()
    const cpu = device(p, 'CPU1')
    const mark = 'Z84C00' + String(mhz).padStart(2, '0') + 'PEG'
    const part = stockParts.find((p) => p.marking === mark)
    assert.deepEqual(part.behavior.ports, cpu.part.behavior.ports)
    const r = part.ratings
    assert.deepEqual([r.addressNs, r.mreqNs, r.readNs, r.setupNs], timing)
    cpu.part = structuredClone(part)
    const m = run(await open(Buffer.from(serialize(p))))
    m.advance(4000)
    assert.match(m.state().terminals[0].lines.join(''), /POLDEN/)
    const clk = device(p, 'ZGEN1')
    clk.params.frequency = mhz * 1e6
    assert.throws(() => run(p), /запас/)
    clk.params.frequency++
    assert.throws(() => run(p), /частот/)
  }
})
