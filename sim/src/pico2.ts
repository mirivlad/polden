import { catalog } from './catalog'
import { wiring } from './mcu-wiring'
import type { Project } from './project'
import { decode } from './resources'

type Core = {
  memory: WebAssembly.Memory
  init(): number
  registers(): number
  tick(us: number): number
  sleeping(): number
  match_low(): number
  match_high(): number
  set_low(n: number): void
  set_high(n: number): void
}
const base = 0x20000000,
  hz = 150000000,
  sio = 0xd0000000,
  adc = 0x400a0000,
  uart = 0x40070000
const ioBank = 0x40028004,
  pads = 0x40038004
export function pico2(p: Project, wasm: WebAssembly.Module) {
  const boards = p.components.filter((c) => c.model === 'PICO2')
  if (boards.length !== 1) throw Error('Нужна одна Pico 2 RISC-V')
  const [mcu] = boards
  const image = p.resources.find((r) => r.id === mcu.firmware)
  if (!image) throw Error('Загрузите BIN в свойствах ' + mcu.id)
  const cpu = { cycles: 0 }
  const micros = () => Math.floor(cpu.cycles / 150)
  let serial = '',
    transmitted = 0,
    input = 0,
    output = 0,
    enabled = 0
  const fn = new Uint8Array(30).fill(31),
    pad = new Uint32Array(30).fill(0x116)
  let cs = 0,
    ready = 0,
    result = 0
  let sample: { cycle: number; channel: number; voltage: number; code: number } | undefined
  const pins = catalog.PICO2.pins
    .filter((pin) => pin.startsWith('gp'))
    .map((pin) => {
      const n = Number(pin.slice(2)),
        bit = 1 << n
      return {
        pin,
        state: () =>
          fn[n] === 5 && enabled & bit && !(pad[n] & 0x180)
            ? Number(!!(output & bit))
            : pad[n] & 8
              ? 3
              : pad[n] & 4
                ? 4
                : 2,
        input: (high: boolean) => {
          input = high && (pad[n] & 0x140) === 0x40 ? input | bit : input & ~bit
        },
      }
    })
  const io = wiring(p, mcu, pins, cpu, hz, 0.005)
  const core = new WebAssembly.Instance(wasm, { env: { read32, write32 } }).exports as unknown as Core
  const ram = new Uint8Array(core.memory.buffer, core.init(), 520 * 1024)
  const registers = new Uint32Array(core.memory.buffer, core.registers(), 32)
  const bytes = decode(image)
  if (bytes.length < 4 || (bytes[0] & 3) !== 3)
    throw Error('Pico 2 · требуется BIN RV32IM с точкой входа 0x20000000')
  ram.set(bytes)
  let pc = base
  function unsupported(a: number): never {
    throw Error('Pico 2 · неизвестный регистр 0x' + a.toString(16) + ' · PC 0x' + pc.toString(16))
  }
  function read32(a: number): number {
    a >>>= 0
    if (a >= ioBank && a < ioBank + 240 && (a - ioBank) % 8 === 0) return fn[(a - ioBank) / 8]
    if (a >= pads && a < pads + 120 && a % 4 === 0) return pad[(a - pads) / 4]
    switch (a) {
      case sio + 4:
        return input
      case sio + 16:
        return output
      case sio + 48:
        return enabled
      case sio + 0x1b0:
        return micros() >>> 0
      case sio + 0x1b4:
        return Math.floor(micros() / 2 ** 32)
      case sio + 0x1b8:
        return core.match_low()
      case sio + 0x1bc:
        return core.match_high()
      case adc:
        return cs | (cs & 1 && cpu.cycles >= ready ? 256 : 0)
      case adc + 4:
        if (sample && cpu.cycles >= ready) result = sample.code
        return result
      case uart + 0x18:
        return 0x90
      default:
        return unsupported(a)
    }
  }
  function update(value: number, mask: number, offset: number) {
    return offset === 0 ? mask : offset === 8 ? value | mask : offset === 16 ? value & ~mask : value ^ mask
  }
  function write32(a: number, v: number) {
    a >>>= 0
    if (a >= ioBank && a < ioBank + 240 && (a - ioBank) % 8 === 0) fn[(a - ioBank) / 8] = v & 31
    else if (a >= pads && a < pads + 120 && a % 4 === 0) pad[(a - pads) / 4] = v
    else if (a >= sio + 16 && a <= sio + 40 && a % 8 === 0) output = update(output, v, a - sio - 16)
    else if (a >= sio + 48 && a <= sio + 72 && a % 8 === 0) enabled = update(enabled, v, a - sio - 48)
    else if (a === sio + 0x1b8) return core.set_low(v)
    else if (a === sio + 0x1bc) return core.set_high(v)
    else if (a === adc) {
      if (v & 8) throw Error('Pico 2 · доступно одиночное преобразование ADC')
      cs = v & 0xf001
      if ((v & 5) === 5 && cpu.cycles >= ready) {
        const channel = cs >> 12
        if (channel > 2) throw Error('Pico 2 · доступны ADC0–ADC2')
        const voltage = io.voltage('gp' + (channel + 26))
        if (voltage > 3.3) throw Error('Pico 2 · превышены 3,3 В на ADC' + channel)
        if (sample) result = sample.code
        const code = Math.min(4095, Math.floor((voltage * 4096) / 3.3))
        ready = cpu.cycles + 300
        sample = { cycle: cpu.cycles, channel, voltage, code }
      }
      return
    } else if (a === uart) {
      transmitted = cpu.cycles
      serial = (serial + String.fromCharCode(v & 255)).slice(-256)
      return
    } else if ([uart + 0x24, uart + 0x28, uart + 0x2c, uart + 0x30].includes(a)) return
    else unsupported(a)
    io.propagate()
  }
  return {
    change: io.change,
    blockCycles: io.blockCycles,
    advance(cycles: number, breakpoint?: number) {
      const end = cpu.cycles + cycles
      if (!Number.isSafeInteger(end) || cycles <= 0) throw Error('Неверное время Pico 2')
      do {
        if (pc < base || pc >= base + ram.length || pc % 4)
          throw Error('Pico 2 · проверьте программу и mtvec · PC 0x' + pc.toString(16))
        const before = micros()
        if (core.sleeping()) {
          const alarm = (core.match_high() >>> 0) * 2 ** 32 + (core.match_low() >>> 0)
          cpu.cycles = Math.min(end, Math.max(cpu.cycles + 1, alarm * 150))
        } else cpu.cycles++
        pc = core.tick(micros() - before) >>> 0
        if (pc === breakpoint) return true
      } while (cpu.cycles < end)
      return false
    },
    state(address = base) {
      const offset = Math.min(ram.length - 1, Math.max(0, address - base || 0))
      return {
        ...io.state(),
        cycles: cpu.cycles,
        hz,
        pc,
        registers: registers.slice(),
        sram: ram.slice(offset, offset + 32),
        serial,
        transmitted,
        sample,
      }
    },
  }
}
