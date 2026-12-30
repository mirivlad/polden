import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stockParts, validatePart, offsets, binding, matches, samePinout } from '../dist/parts.js'
import { open, serialize, pinPositions, blank, check } from '../dist/project.js'
import { networks, erc } from '../dist/circuit.js'
import { labelBuses } from '../dist/editor.js'
import { computer } from '../dist/z80.js'
const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const part = (mark) => structuredClone(stockParts.find((p) => p.marking.startsWith(mark)))
function instance(id, mark) {
  const def = part(mark)
  return {
    id,
    model: binding[def.behavior.kind],
    part: def,
    offsets: offsets(def),
    turn: 0,
    x: 0,
    y: 0,
    params: {},
  }
}
function connect(p, a, b) {
  p.wires.push({ id: 'W' + (p.wires.length + 1), a, b, bends: [] })
}
test('physical numbers, UGO and model bindings are validated independently', () => {
  const chip = part('КР')
  assert.equal(chip.sections.length, 5)
  assert.equal(chip.behavior.ports.y3, 8)
  assert(matches(chip, 'KR1533la3', 5, 12, 8, 4))
  assert(!matches(chip, '', 5, 10, 8, 4))
  for (const damage of [
    (p) => (p.package.pins[0].number = 2),
    (p) => (p.package.pins[0].direction = 'output'),
    (p) => (p.sections[0].pins[0].number = 2),
    (p) => (p.behavior.ports.y1 = 2),
    (p) => (p.ratings.minV = 9),
    (p) => p.sections[0].graphics.push({ type: 'script' }),
    (p) => (p.behavior.kind = 'constructor'),
  ]) {
    const copy = structuredClone(chip)
    damage(copy)
    assert.throws(() => validatePart(copy))
  }
  const p = blank()
  p.components.push(instance('DD1', 'КР'))
  assert.equal(pinPositions(p.components[0], p).length, 14)
  assert.throws(() => check({ ...p, schemaVersion: 6 }))
  p.components[0].model = 'ROM'
  assert.throws(() => serialize(p))
})
async function board(mark) {
  const p = await open(await readFile('dist/Examples/z80.psim'))
  const rom = p.components.find((c) => c.id === 'ROM1')
  const ram = p.components.find((c) => c.id === 'RAM1')
  Object.assign(rom, instance('ROM1', mark))
  Object.assign(ram, instance('RAM1', 'AS6'))
  p.components.push({ id: 'TAP1', model: 'TAP', x: 0, y: 0, turn: 0, params: {} })
  p.labels = p.labels.filter((l) => !/^R(OM|AM)1\.(a|d|ctrl)$/.test(l.at))
  labelBuses(p)
  for (const id of ['ROM1', 'RAM1']) {
    connect(p, id + '.vcc', 'V1.p')
    connect(p, id + '.gnd', 'V1.n')
  }
  connect(p, 'ROM1.' + (mark === 'AT27' ? 'vpp' : 'we'), 'V1.p')
  return check(p)
}
test('hardware memory survives project transfer; address, OE, CE, rails and access budget fail independently', async () => {
  for (const kind of ['AT27', 'AT28']) {
    const p = await board(kind)
    assert.deepEqual(
      erc(p).filter((i) => i.code === 'error'),
      [],
    )
    const before = networks(p)
    const rom = p.components.find((c) => c.id === 'ROM1')
    rom.turn = 1
    rom.fill = 85
    const copy = await open(Buffer.from(serialize(p)))
    assert.deepEqual(networks(copy), before)
    const machine = computer(copy, wasm)
    machine.advance(3000)
    assert.equal(machine.state().memory[0x7000], 85)
    assert.match(machine.state().terminals[0].lines.join(''), /POLDEN/)
    for (const [damage, re] of [
      [(p) => (p.labels.find((l) => l.at === 'ROM1.a1').text = 'A0'), /A1/],
      [(p) => (p.labels.find((l) => l.at === 'ROM1.oe').text = 'WR'), /OE/],
      [(p) => (p.wires = p.wires.filter((w) => ![w.a, w.b].includes('ROM1.cs'))), /CE/],
      [(p) => (p.wires = p.wires.filter((w) => w.a !== 'ROM1.vcc')), /питани/],
      [(p) => p.wires.push({ id: 'Fault', a: 'TAP1.d0', b: 'TAP1.d1', bends: [] }), /замыкание/],
    ]) {
      const fault = structuredClone(copy)
      damage(fault)
      assert.throws(() => computer(fault, wasm), re)
    }
    const conflict = structuredClone(copy)
    conflict.components.find((c) => c.model === 'DEC').params.base1 = 0
    assert(erc(conflict).some((i) => i.message.includes('конфликт драйверов')))
    const rail = structuredClone(copy)
    rail.components.find((c) => c.model === 'V').params.value = 6
    assert(erc(rail).some((i) => i.message.includes('вне диапазона')))
    const cpu = copy.components.find((c) => c.model === 'Z80')
    cpu.params.frequency = 10e6
    if (kind === 'AT28') assert.throws(() => computer(copy, wasm), /tACC/)
    else assert.doesNotThrow(() => computer(copy, wasm))
    cpu.params.frequency = 2e6
    assert.doesNotThrow(() => computer(copy, wasm))
  }
})
test('ERC distinguishes unverified characteristics, drive conflicts, current and level limits', () => {
  const p = blank()
  const gate = instance('DD1', 'КР')
  p.components.push(gate)
  connect(p, 'DD1.y1', 'DD1.a2')
  Object.assign(gate.part.ratings, { outputMa: 0.1, highInV: 3 })
  connect(p, 'DD1.y3', 'DD1.y4')
  const errors = erc(p)
    .filter((i) => i.code === 'error')
    .map((i) => i.message)
    .join()
  assert.match(errors, /активных выхода/)
  assert.match(errors, /перегрузка/)
  assert.match(errors, /уровни/)
  assert(erc(p).some((i) => i.code === 'limit'))
  assert(erc(p).some((i) => i.code === 'warning'))
})

test('SCR terminals, numeric model and v8 gate are mandatory', () => {
  const p = blank()
  const scr = instance('VS1', 'SCR')
  p.components.push(scr)
  assert.equal(JSON.parse(serialize(p)).schemaVersion, 8)
  assert.throws(() => check({ ...p, schemaVersion: 7 }))
  for (const params of [
    undefined,
    { Is: 1e-14 },
    { ...scr.part.behavior.parameters, Rg: 0 },
    { ...scr.part.behavior.parameters, Rb: '1k\n.end' },
  ]) {
    const copy = structuredClone(scr.part)
    copy.behavior.parameters = params
    assert.throws(() => validatePart(copy))
  }
})

test('Alliance SRAM ordering options share timing, but package pin numbers differ', () => {
  for (const [family, options, rotated, controls] of [
    ['AS6C62256-55', ['PCN', 'SCN', 'SIN'], ['STCN', 'STIN'], [7, 21, 27, 1, 6, 17]],
    ['AS6C4008-55', ['PCN', 'SIN', 'ZIN'], ['TIN', 'STIN'], [8, 24, 30, 32, 5, 20]],
  ]) {
    const standard = part(family + 'PCN')
    for (const suffix of [...options, ...rotated]) {
      const candidate = part(family + suffix)
      assert.equal(candidate.marking, family + suffix)
      assert.equal(samePinout(standard, candidate), options.includes(suffix))
      if (rotated.includes(suffix)) {
        const { vcc, gnd, cs, oe, we, a0 } = candidate.behavior.ports
        assert.deepEqual([vcc, gnd, cs, oe, we, a0], controls)
      }
      assert.equal(candidate.ratings.enableNs, 30)
      assert(matches(candidate, family, 2.7, 55, NaN, 8))
      assert(!matches(candidate, family, 5.6, 55, NaN, 8))
      assert(!matches(candidate, family, 5, 54, NaN, 8))
    }
  }
})

test('КТ grades are searchable and different transistor packages cannot silently swap leads', () => {
  const grades = stockParts.filter((p) => /^КТ(315|361|3102|3107)/.test(p.marking))
  assert.equal(grades.length, 43)
  for (const p of grades) validatePart(p)
  for (const [query, marking] of [
    ['KT315G', 'КТ315Г'],
    ['кт-315ж1', 'КТ315Ж1'],
    ['KT3102BM', 'КТ3102БМ'],
    ['KT3107ZH', 'КТ3107Ж'],
  ]) assert(matches(part(marking), query, NaN, NaN, NaN, NaN))
  const flat = part('КТ315Г')
  const round = part('КТ315Г1')
  assert.deepEqual(flat.behavior.ports, { e: 1, c: 2, b: 3 })
  assert.deepEqual(round.behavior.ports, { b: 1, c: 2, e: 3 })
  assert.deepEqual(part('КТ3102БМ').behavior.ports, { e: 1, b: 2, c: 3 })
  assert.equal(samePinout(flat, round), false)
  assert.equal(samePinout(flat, part('КТ361Г')), false)
  assert.equal(samePinout(flat, part('КТ315Б')), true)
})
