import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { board } from '../dist/avr.js'
import { open, serialize } from '../dist/project.js'

const project = async () => open(await readFile('dist/Examples/thermostat.psim'))
const near = (a, b, tol = 1e-8) => assert(Math.abs(a - b) < tol, a + ' vs ' + b)
const lcd = (b) => b.state().screens[0].lines.map((s) => s.trim())

test('ADC conversion, ISR vector and PD6 drive the load at instruction boundaries', async () => {
  const b = board(await project())
  assert.throws(() => b.advance(0), /продвижения/)
  assert(b.advance(100000, 0x54))
  const first = b.state()
  assert.equal(first.sample.code, 266)
  assert.equal(first.sample.voltage, 1.3)
  assert.equal(first.registers.length, 32)
  assert.equal(b.cpu.data[0x78] + 256 * b.cpu.data[0x79], first.sample.code)
  assert(first.cycles - first.sample.cycle >= 25 * 8)
  assert.equal(first.heat[0].power, 0)
  b.advance(600)
  const {
    heat: [load],
    trace,
  } = b.state()
  assert.equal(load.power, 5)
  assert(load.edge.cycle > first.cycles)
  assert.equal(load.edge.cycle, trace.find((e) => e.pin === 'pd6' && e.value === 1).cycle)
  b.advance(500000)
  const frame = b.state()
  const exact = (cycle) => 40 - 20 * Math.exp(-(cycle - load.edge.cycle) / 2e6)
  near(frame.heat[0].temperature, exact(frame.cycles))
  near(frame.sample.voltage, 0.5 + 0.04 * exact(frame.sample.cycle))
  assert(frame.sample.code > first.sample.code)
  assert.match(lcd(b)[0], /^TEMP: 24\./)
  b.change('ENABLE', 0)
  b.advance(60000)
  const off = b.state().heat[0]
  assert.equal(off.power, 0)
  b.advance(500000)
  near(
    b.state().heat[0].temperature,
    20 + (off.edge.temperature - 20) * Math.exp(-(b.cpu.cycles - off.edge.cycle) / 2e6),
  )
})

test('thermal response follows actual supply, sensor net and load resistance', async () => {
  for (const pin of ['en', 'temp', 'vcc']) {
    const p = await project()
    p.wires = p.wires.filter((w) => w.a !== 'HEAT1.' + pin)
    if (pin === 'vcc') {
      assert.throws(() => board(p), /HEAT1/)
      continue
    }
    const b = board(p)
    b.advance(300000)
    assert.equal(b.state().heat[0].temperature, 20)
    assert.equal(b.state().heat[0].power, 0)
    if (pin === 'temp') assert.deepEqual(lcd(b), ['SENSOR ERROR', 'SET:30 HEAT:OFF'])
    else assert.equal(b.state().levels.LED1, 1)
  }
  const p = await project()
  const params = p.components.find((c) => c.model === 'HEAT').params
  params.resistance = 10
  const b = board(p)
  b.advance(400000)
  assert.equal(b.state().heat[0].power, 2.5)
  assert(b.state().heat[0].temperature < 22)
  params.capacity = 0
  assert.throws(() => serialize(p), /теплоёмкость/)
})

test('replay after transfer: hysteresis, setpoint, ambient, simultaneous actions and fault', async () => {
  const p = await project()
  const log = [
    [2000000, 'SET', 1],
    [2100000, 'SET', 0],
    [2400000, 'HEAT1.ambient', 10],
    [2400000, 'ENABLE', 0],
    [2800000, 'ENABLE', 1],
    [3000000, 'HEAT1.fault', 1],
    [3300000, 'HEAT1.fault', 0],
    [3500000, 'HEAT1.ambient', 35],
  ]
  function run(p, block, step) {
    const b = board(p, step)
    const switches = [],
      readings = []
    const events = log.slice()
    for (let at = 100000; at <= 4500000; at += 100000) {
      while (b.cpu.cycles < at) {
        b.advance(Math.min(block, at - b.cpu.cycles))
        const { edge } = b.state().heat[0]
        if (edge && switches.at(-1)?.cycle !== edge.cycle) switches.push(edge)
      }
      assert(b.cpu.cycles - at <= 4)
      while (events[0]?.[0] === at) {
        const [, id, value] = events.shift()
        b.change(id, value)
      }
      const f = b.state()
      readings.push({ cycles: f.cycles, load: f.heat[0], adc: f.sample, lcd: lcd(b) })
    }
    assert.equal(events.length, 0)
    return { switches, readings }
  }
  const a = run(p, 40000, 0.005)
  const copy = await open(new TextEncoder().encode(serialize(p)))
  const b = run(copy, 17000, 0.0025)
  assert.deepEqual(
    a.switches.map((e) => e.power),
    [5, 0, 5, 0, 5, 0, 5, 0, 5, 0],
  )
  assert(a.switches[1].temperature >= 30.4 && a.switches[1].temperature < 30.8)
  assert(a.switches[2].temperature <= 29.6 && a.switches[2].temperature > 29.2)
  assert.match(a.readings[21].lcd[1], /SET:31/)
  assert.equal(a.readings[25].load.power, 0)
  assert.equal(a.readings[28].load.power, 5)
  assert.deepEqual(a.readings[31].lcd, ['SENSOR ERROR', 'SET:31 HEAT:OFF'])
  assert.equal(a.readings[33].load.power, 5)
  assert(a.readings.at(-1).load.temperature > 31)
  assert.equal(a.switches.length, b.switches.length)
  for (const [i, edge] of a.switches.entries()) {
    assert.equal(edge.cycle, b.switches[i].cycle)
    assert.equal(edge.power, b.switches[i].power)
    near(edge.temperature, b.switches[i].temperature)
  }
  for (const [i, point] of a.readings.entries()) {
    const other = b.readings[i]
    assert.equal(point.cycles, other.cycles)
    assert.equal(point.adc.code, other.adc.code)
    assert.equal(point.adc.cycle, other.adc.cycle)
    assert.deepEqual(point.lcd, other.lcd)
    near(point.load.temperature, other.load.temperature)
    near(point.adc.voltage, other.adc.voltage)
  }
})
