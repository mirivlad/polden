import {
  CPU,
  AVRADC,
  ADCMuxInputType,
  adcConfig,
  avrInstruction,
  AVRIOPort,
  PinState,
  portBConfig,
  portCConfig,
  portDConfig,
  AVRTimer,
  timer0Config,
  timer1Config,
  timer2Config,
  AVRUSART,
  usart0Config,
} from 'avr8js'
import { networks } from './circuit'
import { decode } from './resources'
import type { Project, Component } from './project'
import { heater } from './thermal'
import { LCD1602 } from './lcd'

export function board(p: Project, maxStep = 0.005) {
  const parts = (model: string) => p.components.filter((c) => c.model === model)
  const [mcu] = parts('AVR')
  if (parts('AVR').length !== 1) throw Error('Нужен один ATmega328P')
  const unsupported = p.components.find(
    (c) => !['AVR', 'LCD', 'HEAT', 'V', 'G', 'PWR', 'BTN', 'IN', 'OUT', 'LED', 'R'].includes(c.model),
  )
  if (unsupported) throw Error('МК не поддерживает ' + unsupported.id + ' в цифровом режиме')
  const image = p.resources.find((r) => r.id === mcu.firmware)
  if (!image) throw Error('Загрузите Intel HEX в свойствах ' + mcu.id)
  const nets = networks(p)
  const net = (part: Component, pin: string) => nets.get(part.id + '.' + pin)!
  const [source] = parts('V')
  if (parts('V').length !== 1 || source.params.value !== 5) throw Error('Подключите один источник 5 В')
  const gnd = net(source, 'n'),
    vcc = net(source, 'p')
  for (const c of [mcu, ...parts('LCD'), ...parts('HEAT')]) {
    if (gnd === vcc || net(c, 'vcc') !== vcc || net(c, 'gnd') !== gnd)
      throw Error('Проверьте VCC и GND ' + c.id)
  }
  if (parts('G').some((c) => net(c, 'g') !== gnd)) throw Error('Проверьте общий провод')
  const flash = new Uint8Array(32768).fill(255)
  flash.set(decode(image))
  const cpu = new CPU(new Uint16Array(flash.buffer), 2048)
  const hz = mcu.params.frequency
  const ports = [portBConfig, portCConfig, portDConfig].map((config) => new AVRIOPort(cpu, config))
  for (const config of [timer0Config, timer1Config, timer2Config]) new AVRTimer(cpu, config)
  const uart = new AVRUSART(cpu, usart0Config, hz)
  let serial = '',
    transmitted = 0
  uart.onByteTransmit = (byte) => {
    transmitted = cpu.cycles
    serial = (serial + String.fromCharCode(byte)).slice(-256)
  }
  const gpio = ports.flatMap((port, i) =>
    Array.from({ length: i === 1 ? 6 : 8 }, (_, bit) => {
      const pin = 'p' + 'bcd'[i] + bit
      return { port, bit, pin, wire: net(mcu, pin) }
    }),
  )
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
  // Sample the wired input at ADSC. avr8js handles conversion delay, ADIF and the ADC interrupt.
  const adc = new AVRADC(cpu, adcConfig)
  const convert = adc.onADCRead
  const channels = gpio.filter((g) => g.port === ports[1])
  let sample: { cycle: number; channel: number; voltage: number; code: number } | undefined
  adc.onADCRead = (input) => {
    if (input.type === ADCMuxInputType.SingleEnded && input.channel < channels.length) {
      const { channel } = input
      const { wire } = channels[channel]
      const sensor = sensors.get(wire)
      sensor?.advance(cpu.cycles)
      const voltage = sensor ? sensor.voltage() : read(wire) === 1 ? 5 : 0
      adc.channelValues[channel] = voltage
      sample = {
        cycle: cpu.cycles,
        channel,
        voltage,
        code: Math.min(1023, Math.floor((voltage / adc.referenceVoltage) * 1024)),
      }
    }
    convert(input)
  }
  function propagate() {
    values.clear()
    for (const [key, value] of fixed) values.set(key, value)
    for (const { port, bit, pin, wire } of gpio) {
      const state = port.pinState(bit)
      if (state === PinState.Low || state === PinState.High) {
        if (values.has(wire) || sensors.has(wire)) throw Error('Конфликт выходов ' + pin)
        values.set(wire, state)
      }
    }
    for (const { port, bit, wire } of gpio)
      if (port.pinState(bit) === PinState.InputPullUp && !values.has(wire)) values.set(wire, 1)
    for (const { port, bit, pin, wire } of gpio) {
      const value = read(wire)
      if (port.pinState(bit) >= PinState.Input) port.setPin(bit, value === 1)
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
  ports.forEach((port) => port.addListener(propagate))
  propagate()
  return {
    cpu,
    hz,
    blockCycles: Math.max(1, Math.floor(hz / (loads.length ? 25 : 100))),
    change(id: string, value: number) {
      for (const { load } of loads) load.change(cpu.cycles, id, value)
      const part = inputs.find((c) => c.id === id)
      if (part) {
        fixed.set(net(part, 'd'), value)
        propagate()
      }
    },
    advance(cycles: number, breakpoint?: number) {
      const end = cpu.cycles + cycles
      if (!Number.isSafeInteger(end) || end <= cpu.cycles) throw Error('Нет продвижения времени AVR')
      do {
        const opcode = cpu.progMem[cpu.pc]
        if (opcode === 0x9588 || opcode === 0x95e8 || opcode === 0x95f8)
          throw Error('SLEEP и SPM не поддерживаются · PC 0x' + (cpu.pc * 2).toString(16))
        const before = cpu.cycles
        avrInstruction(cpu)
        cpu.tick()
        if (cpu.cycles <= before) throw Error('Нет продвижения времени AVR')
        if (cpu.pc * 2 === breakpoint) return true
      } while (cpu.cycles < end)
      return false
    },
    state() {
      const levels: Record<string, number> = {}
      for (const c of [...inputs, ...parts('OUT')]) levels[c.id] = read(net(c, 'd'))
      for (const { id, a, k } of lights) levels[id] = Number(read(a) === 1 && read(k) === 0)
      return {
        cycles: cpu.cycles,
        hz,
        pc: cpu.pc * 2,
        registers: cpu.data.slice(0, 32),
        sram: cpu.data.slice(256),
        serial,
        transmitted,
        trace,
        levels,
        heat: loads.map(({ load }) => load.state(cpu.cycles)),
        sample,
        screens: screens.map(({ id, lcd }) => ({ id, lines: lcd.lines() })),
      }
    },
  }
}
export type Frame = ReturnType<ReturnType<typeof board>['state']>
