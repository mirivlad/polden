import { networks } from './circuit'
import type { Project, Component } from './project'
import { heater } from './thermal'
import { LCD1602 } from './lcd'

// Both cores use 0 and 1 for outputs, 2 for input and 3 for input with pull-up.
type Pin = { pin: string; state(): number; input(value: boolean): void }
export function wiring(
  p: Project,
  mcu: Component,
  pins: Pin[],
  cpu: { cycles: number },
  hz: number,
  maxStep: number,
) {
  const parts = (model: string) => p.components.filter((c) => c.model === model)
  const unsupported = p.components.find(
    (c) => ![mcu.model, 'LCD', 'HEAT', 'V', 'G', 'PWR', 'BTN', 'IN', 'OUT', 'LED', 'R'].includes(c.model),
  )
  if (unsupported) throw Error('МК не поддерживает ' + unsupported.id + ' в цифровом режиме')
  const nets = networks(p)
  const net = (part: Component, pin: string) => nets.get(part.id + '.' + pin)!
  const [source] = parts('V')
  if (parts('V').length !== 1 || source.params.value !== 5) throw Error('Подключите один источник 5 В')
  const gnd = net(source, 'n'),
    vcc = net(source, 'p')
  for (const c of [mcu, ...parts('LCD'), ...parts('HEAT')]) {
    if (
      gnd === vcc ||
      net(c, ['PICO', 'PICO2'].includes(c.model) ? 'vsys' : 'vcc') !== vcc ||
      net(c, 'gnd') !== gnd
    )
      throw Error('Проверьте VCC и GND ' + c.id)
  }
  if (parts('G').some((c) => net(c, 'g') !== gnd)) throw Error('Проверьте общий провод')

  const gpio = pins.map((g) => ({ ...g, wire: net(mcu, g.pin) }))
  if (mcu.model !== 'AVR' && gpio.some((g) => g.wire === vcc)) throw Error('На GPIO Pico нельзя подавать 5 В')
  const inputs = [...parts('BTN'), ...parts('IN')]
  const fixed = new Map([
    [gnd, 0],
    [vcc, 1],
  ])
  for (const c of inputs) {
    const wire = net(c, 'd')
    if (fixed.has(wire)) throw Error('Конфликт источников ' + c.id)
    fixed.set(wire, c.params.level ?? 0)
  }
  const sensors = new Map<string, ReturnType<typeof heater>>()
  const loads = parts('HEAT').map((part) => {
    const sensor = net(part, 'temp')
    if (fixed.has(sensor) || sensors.has(sensor)) throw Error('Конфликт источников TEMP ' + part.id)
    const load = heater(part, hz, maxStep)
    sensors.set(sensor, load)
    return { load, enable: net(part, 'en') }
  })
  const screens = parts('LCD').map((c) => ({
    id: c.id,
    lcd: new LCD1602(hz),
    pins: ['e', 'rs', 'rw', 'd4', 'd5', 'd6', 'd7'].map((k) => net(c, k)),
  }))
  const lights = parts('LED').map((c) => {
    const lead = (pin: string) => {
      const wire = net(c, pin)
      const r = parts('R').find((r) => [net(r, 'a'), net(r, 'b')].includes(wire))
      return r ? net(r, net(r, 'a') === wire ? 'b' : 'a') : wire
    }
    return { id: c.id, a: lead('a'), k: lead('k') }
  })
  const values = new Map<string, number>()
  const read = (wire: string) => values.get(wire) ?? -1
  const trace: { cycle: number; pin: string; value: number }[] = []
  const previous = new Map<string, number>()

  function voltage(pin: string) {
    const wire = net(mcu, pin)
    const sensor = sensors.get(wire)
    sensor?.advance(cpu.cycles)
    return sensor ? sensor.voltage() : read(wire) === 1 ? (mcu.model !== 'AVR' ? 3.3 : 5) : 0
  }
  function propagate() {
    values.clear()
    for (const [key, value] of fixed) values.set(key, value)
    for (const { state: mode, pin, wire } of gpio) {
      const state = mode()
      if (state === 0 || state === 1) {
        if (values.has(wire) || sensors.has(wire)) throw Error('Конфликт выходов ' + pin)
        values.set(wire, state)
      }
    }
    for (const { state: mode, wire } of gpio) if (mode() === 3 && !values.has(wire)) values.set(wire, 1)
    for (const { state: mode, wire } of gpio) if (mode() === 4 && !values.has(wire)) values.set(wire, 0)
    for (const { state: mode, input, pin, wire } of gpio) {
      const value = read(wire)
      if (mode() >= 2) input(value === 1)
      if (previous.get(pin) !== value) {
        previous.set(pin, value)
        if (trace.length >= 128) trace.shift()
        trace.push({ cycle: cpu.cycles, pin, value })
      }
    }
    // Settle all digital drivers before switching the load at this instruction boundary.
    for (const { load, enable } of loads) load.drive(cpu.cycles, read(enable) === 1)
    for (const { lcd, pins } of screens) {
      const [e, rs, rw, ...bits] = pins.map(read)
      lcd.signal(cpu.cycles, e, rs, rw, bits.includes(-1) ? -1 : bits.reduce((n, b, i) => n | (b << i), 0))
    }
  }

  propagate()
  return {
    propagate,
    voltage,
    blockCycles: Math.max(1, Math.floor(hz / (loads.length ? 25 : 100))),
    change(id: string, value: number) {
      for (const { load } of loads) load.change(cpu.cycles, id, value)
      const part = inputs.find((c) => c.id === id)
      if (part) {
        fixed.set(net(part, 'd'), value)
        propagate()
      }
    },
    state() {
      const levels: Record<string, number> = {}
      for (const c of [...inputs, ...parts('OUT')]) levels[c.id] = read(net(c, 'd'))
      for (const { id, a, k } of lights) levels[id] = Number(read(a) === 1 && read(k) === 0)
      return {
        trace,
        levels,
        heat: loads.map(({ load }) => load.state(cpu.cycles)),
        screens: screens.map(({ id, lcd }) => ({ id, lines: lcd.lines() })),
      }
    },
  }
}
