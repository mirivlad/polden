import { Simulator } from 'rp2040js'
import { catalog } from './catalog'
import { wiring } from './mcu-wiring'
import type { Project } from './project'
import { decode } from './resources'

const flash = 0x10000000,
  ram = 0x20000000,
  hz = 125000000
export function pico(p: Project) {
  const boards = p.components.filter((c) => c.model === 'PICO')
  if (boards.length !== 1) throw Error('Нужна одна Raspberry Pi Pico')
  const [mcu] = boards
  const image = p.resources.find((r) => r.id === mcu.firmware)
  if (!image) throw Error('Загрузите BIN в свойствах ' + mcu.id)
  const bytes = decode(image)
  const vectors = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const sp = bytes.length >= 8 ? vectors.getUint32(0, true) : 0
  const reset = bytes.length >= 8 ? vectors.getUint32(4, true) : 0
  if (
    sp <= ram ||
    sp > ram + 0x42000 ||
    sp % 4 ||
    !(reset & 1) ||
    reset < flash + 8 ||
    reset >= flash + bytes.length
  )
    throw Error('Pico · требуется BIN с таблицей векторов по 0x10000000 и точкой входа Thumb')
  const { rp2040: chip, clock } = new Simulator()
  const { core } = chip
  chip.flash.set(bytes)
  core.VTOR = flash
  core.SP = sp
  core.PC = reset - 1
  chip.onBreak = () => {
    throw Error('BKPT · PC 0x' + core.PC.toString(16))
  }
  const cpu = { cycles: 0 }
  const pins = catalog.PICO.pins
    .filter((pin) => pin.startsWith('gp'))
    .map((pin) => {
      const pad = chip.gpio[Number(pin.slice(2))]
      return { pin, pad, state: () => pad.value, input: (v: boolean) => pad.setInputValue(v) }
    })
  const io = wiring(p, mcu, pins, cpu, hz, 0.005)
  for (const { pad } of pins) pad.addListener(io.propagate)
  let serial = '',
    transmitted = 0
  chip.uart[0].onByte = (byte) => {
    transmitted = cpu.cycles
    serial = (serial + String.fromCharCode(byte)).slice(-256)
  }
  let sample: { cycle: number; channel: number; voltage: number; code: number } | undefined
  const convert = chip.adc.onADCRead
  chip.adc.onADCRead = (channel) => {
    if (channel > 2) throw Error('Pico · доступны ADC0–ADC2')
    const voltage = io.voltage('gp' + (channel + 26))
    if (voltage > 3.3) throw Error('Pico · превышены 3,3 В на ADC' + channel)
    const code = Math.min(4095, Math.floor((voltage * 4096) / 3.3))
    chip.adc.channelValues[channel] = code
    sample = { cycle: cpu.cycles, channel, voltage, code }
    convert(channel)
  }
  return {
    change: io.change,
    blockCycles: io.blockCycles,
    advance(cycles: number, breakpoint?: number) {
      const end = cpu.cycles + cycles
      if (!Number.isSafeInteger(end) || cycles <= 0) throw Error('Неверное время Pico')
      // A sleeping CPU skips idle ticks, but cannot run past the next peripheral interrupt.
      do {
        if (
          !core.waiting &&
          !(
            (core.PC >= flash && core.PC < flash + bytes.length) ||
            (core.PC >= ram && core.PC < ram + chip.sram.length)
          )
        )
          throw Error('Pico · выход за границы программы · PC 0x' + core.PC.toString(16))
        const delta = core.waiting
          ? Math.min(end - cpu.cycles, Math.ceil(clock.nanosToNextAlarm / 8) || end - cpu.cycles)
          : core.executeInstruction()
        if (!(delta > 0)) throw Error('Нет продвижения времени Pico')
        cpu.cycles += delta
        clock.tick(delta * 8)
        // IRQ vectors in rp2040js may retain the Thumb bit. Breakpoints use byte addresses.
        if ((core.PC & ~1) === breakpoint) return true
      } while (cpu.cycles < end)
      return false
    },
    state(address = ram) {
      const offset = Math.min(chip.sram.length - 1, Math.max(0, address - ram || 0))
      return {
        ...io.state(),
        cycles: cpu.cycles,
        hz,
        pc: core.PC & ~1,
        registers: core.registers.slice(),
        sram: chip.sram.slice(offset, offset + 32),
        serial,
        transmitted,
        sample,
      }
    },
  }
}
export type PicoFrame = ReturnType<ReturnType<typeof pico>['state']>
