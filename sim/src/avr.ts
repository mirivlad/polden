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
import { wiring } from './mcu-wiring'
import type { Project } from './project'
import { decode } from './resources'

export function board(p: Project, maxStep = 0.005) {
  const parts = (model: string) => p.components.filter((c) => c.model === model)
  const [mcu] = parts('AVR')
  if (parts('AVR').length !== 1) throw Error('Нужен один ATmega328P')
  const image = p.resources.find((r) => r.id === mcu.firmware)
  if (!image) throw Error('Загрузите Intel HEX в свойствах ' + mcu.id)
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
      return { pin, state: () => port.pinState(bit), input: (v: boolean) => port.setPin(bit, v) }
    }),
  )
  const io = wiring(p, mcu, gpio, cpu, hz, maxStep)
  // Sample the wired input at ADSC. avr8js handles conversion delay, ADIF and the ADC interrupt.
  const adc = new AVRADC(cpu, adcConfig)
  const convert = adc.onADCRead
  let sample: { cycle: number; channel: number; voltage: number; code: number } | undefined
  adc.onADCRead = (input) => {
    if (input.type === ADCMuxInputType.SingleEnded && input.channel < 6) {
      const { channel } = input
      const voltage = io.voltage('pc' + channel)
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
  ports.forEach((port) => port.addListener(io.propagate))
  return {
    cpu,
    hz,
    blockCycles: io.blockCycles,
    change: io.change,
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
      return {
        ...io.state(),
        cycles: cpu.cycles,
        hz,
        pc: cpu.pc * 2,
        registers: cpu.data.slice(0, 32),
        sram: cpu.data.slice(256),
        serial,
        transmitted,
        sample,
      }
    },
  }
}
export type Frame = ReturnType<ReturnType<typeof board>['state']>
