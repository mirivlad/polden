import type { Medium } from '../../components/fdc'
import { logicCapture } from './logic-capture'
import { memoryBus } from './memory-bus'
import { resolvePinBoard } from './pin-board'
import { electricalRules } from './erc'
import { pinsOf } from './project'
import { networks } from './circuit'
import { catalog, retro } from './catalog'
import { decode } from './resources'
import type { Component, Project } from './project'

export const hex = (n: number, width = 4) => n.toString(16).toUpperCase().padStart(width, '0')
type Core = {
  memory: WebAssembly.Memory
  init(): void
  tick(data: number, irq: number): number
  registers(): number
}
type Access = {
  cycle: number
  pc: number
  kind: string
  address: number
  data: number
  driver: string
  target: string
}
const M1 = 1 << 24,
  MREQ = 1 << 25,
  IORQ = 1 << 26,
  RD = 1 << 27,
  WR = 1 << 28,
  HALT = 1 << 29,
  REFRESH = 1 << 30

function terminal() {
  const lines = ['']
  function write(byte: number) {
    if (byte === 12) lines.splice(0, lines.length, '')
    else if (byte === 8) lines[lines.length - 1] = lines.at(-1)!.slice(0, -1)
    else if (byte === 13 || byte === 10) lines.push('')
    else if (byte >= 32 && byte < 127) {
      if (lines.at(-1)!.length === 24) lines.push('')
      lines[lines.length - 1] += String.fromCharCode(byte)
    }
    if (lines.length > 6) lines.shift()
  }
  return { lines, write }
}

// Resolve the physical nets once per power cycle. A memory's origin comes from its CS driver.
function backplane(p: Project, media: (Medium | undefined)[]) {
  const parts = (model: string) => p.components.filter((c) => c.model === model)
  const nets = networks(p)
  const board = resolvePinBoard(p, nets)
  const error = electricalRules(p, nets, board).find((i) => i.code === 'error')
  if (error) throw error
  const [cpu] = parts(board ? 'ZCPU' : 'Z80'),
    [supply] = parts('V')
  const net = (c: Component, pin: string) => nets.get(c.id + '.' + pin)!
  const selects = new Map<string, { base: number; size: number }>()
  if (!board) {
    if (parts('Z80').length !== 1) throw Error('Нужен один процессор Z80')
    if (
      parts('V').length !== 1 ||
      supply.params.value !== 5 ||
      net(supply, 'p') !== net(cpu, 'vcc') ||
      net(supply, 'n') !== net(cpu, 'gnd') ||
      parts('G').some((c) => net(c, 'g') !== net(cpu, 'gnd'))
    )
      throw Error('Подключите источник 5 В к VCC и GND процессора Z80')
    const signals = new Set(catalog.Z80.pins.map((pin) => net(cpu, pin)))
    if (signals.size !== catalog.Z80.pins.length) throw Error('Замыкание шин или питания Z80')
    for (const c of p.components) {
      if (['V', 'PWR', 'G'].includes(c.model)) continue
      if (!retro.includes(c.model)) throw Error('Z80 не поддерживает компонент ' + c.id)
      for (const pin of ['a', 'd', 'ctrl']) {
        if (pinsOf(p, c).includes(pin) && net(c, pin) !== net(cpu, pin))
          throw Error('Подключите ' + c.id + '.' + pin.toUpperCase() + ' к шине Z80')
      }
    }
    for (const c of parts('DEC'))
      for (const i of [0, 1]) {
        const wire = net(c, 'y' + i)
        if (selects.has(wire) || signals.has(wire))
          throw Error('Конфликт выходов дешифратора ' + c.id + '.Y' + i)
        selects.set(wire, { base: c.params['base' + i], size: c.params['size' + i] })
      }
  }
  const memory = new Uint8Array(65536).fill(255)
  const owners: (Component | undefined)[] = board?.owners ?? new Array(65536)
  const map: string[] = []
  const images = new Map<Component, Uint8Array>()
  const dynamic = board?.dynamic
    ? memoryBus(
        p,
        nets,
        cpu,
        parts('V').find((s) => net(s, 'p') === net(cpu, 'vcc')) ?? supply,
        board?.clock,
        media,
      )
    : undefined
  if (!dynamic)
    for (const c of [...parts('ROM'), ...parts('RAM')]) {
      let capacity = 32768
      if (!board) {
        const select = selects.get(net(c, 'cs'))
        if (!select) throw Error('Подключите ' + c.id + '.CS к выходу дешифратора')
        const { base, size } = select
        if (!size) {
          map.push(c.id + ' · отключено')
          continue
        }
        capacity = size
        for (let addr = base; addr < base + size; addr++) {
          if (owners[addr])
            throw Error('Конфликт драйверов D · ' + owners[addr]!.id + ' и ' + c.id + ' · ' + hex(addr))
          owners[addr] = c
        }
      }
      if (c.model === 'ROM') {
        const file = p.resources.find((r) => r.id === c.firmware)
        if (!file) throw Error('Загрузите файл .bin в ' + c.id)
        if (file.size > capacity)
          throw Error(c.id + ' · образ ' + file.size + ' байт больше окна ' + capacity)
        images.set(c, decode(file))
      }
    }
  for (let base = 0; base < owners.length;) {
    const c = owners[base]
    let end = base + 1
    while (end < owners.length && owners[end] === c) end++
    if (c) {
      const source = board?.selects.get(c.id)
      if (map.length < 64)
        map.push(hex(base) + '–' + hex(end - 1) + '  ' + c.id + (source ? ' ← ' + source : ''))
      else if (map.length === 64) map.push('… показаны первые 64 диапазона')
      const image = images.get(c)
      for (let address = base; address < end; address++) {
        // Physical 32 KiB parts always see A0..A14, even for partial windows.
        const offset = board ? address & 32767 : address - base
        memory[address] = image ? (image[offset] ?? c.fill ?? 255) : 0
      }
    }
    base = end
  }
  const keyboards = [...parts('KEY'), ...parts('ZIO')].map((c) => ({
    id: c.id,
    port: c.params.port,
    irq: net(c, 'int') === net(cpu, 'int'),
    keys: [] as number[],
  }))
  const screens = [...parts('TTY'), ...parts('ZIO')].map((c) => ({
    id: c.id,
    port: c.params.outputPort ?? c.params.port,
    ...terminal(),
  }))
  const ports = new Set<number>()
  for (const c of [...keyboards, ...screens]) {
    const end = c.port + Number('keys' in c)
    for (let n = c.port; n <= end; n++) {
      if (ports.has(n)) throw Error('Перекрытие портов · ' + hex(n, 2))
      ports.add(n)
    }
    map.push('IO ' + hex(c.port, 2) + (end > c.port ? '–' + hex(end, 2) : '') + '  ' + c.id)
  }
  for (const c of parts('KEY')) {
    const wire = net(c, 'int')
    if (selects.has(wire) || catalog.Z80.pins.some((k) => k !== 'int' && net(cpu, k) === wire))
      throw Error('Конфликт INT ' + c.id)
  }
  if (board) map.push('', 'CLK ' + board.hz + ' Гц', '/RESET · ' + board.resetCycles + ' т.', ...board.report)
  return {
    cpu,
    memory,
    owners,
    keyboards,
    screens,
    map,
    dynamic,
    hz: board?.hz ?? cpu.params.frequency,
    resetCycles: board?.resetCycles ?? 0,
    clock: board?.clock,
    capture: logicCapture(p, nets, cpu, board?.clock, board?.probes, dynamic?.display?.monitor),
  }
}

export function computer(p: Project, wasm: WebAssembly.Module, media: (Medium | undefined)[] = []) {
  const { cpu, memory, owners, keyboards, screens, map, hz, resetCycles, dynamic, capture, clock } =
    backplane(p, media)
  const core = new WebAssembly.Instance(wasm).exports as unknown as Core
  core.init()
  let cycles = resetCycles,
    pc = 0,
    data = 255,
    pins = 0
  let warning = ''
  const trace: Access[] = []
  let cursor = 0
  let held = 0,
    driven = false
  function tick() {
    const irq = dynamic?.display?.tick() || keyboards.some((k) => k.irq && k.keys.length)
    pins = core.tick(data, Number(irq))
    cycles++
    try {
      transfer()
    } catch (error) {
      const op = pins & IORQ ? (pins & WR ? 'OUT' : 'IN') : pins & WR ? 'WR' : pins & M1 ? 'M1' : 'RD'
      throw Error('PC ' + hex(pc) + ' · ' + op + ' ' + hex(pins & 65535) + ' · ' + (error as Error).message)
    }
    capture.record(cycles, pins, driven ? data : -1, irq)
  }
  function transfer() {
    const address = pins & 65535
    if (pins < 0) pc = address
    const ack = (pins & (M1 | IORQ)) === (M1 | IORQ)
    if (!ack && !(pins & (RD | WR))) {
      driven = false
      held = 0
      return
    }
    if (dynamic) {
      const key = pins & (RD | WR | MREQ | IORQ | 65535)
      if (held === key) return
      held = key
    }
    const write = !!(pins & WR)
    let driver = write ? cpu.id : 'Z',
      target = ''
    data = write ? (pins >>> 16) & 255 : 255
    let kind = ''
    if (ack) {
      kind = 'INT'
      driver = keyboards.find((k) => k.irq && k.keys.length)?.id ?? 'Z'
    } else if (pins & MREQ) {
      const device = owners[address]
      kind = write ? 'WR' : pins & M1 ? 'M1' : 'RD'
      if (dynamic) {
        const r = dynamic.cycle(address, write ? data : undefined, false, !!(pins & M1))
        const physical = r.id ? r.id + ':' + hex(r.offset, 5) : ''
        if (write) target = physical
        else {
          data = r.byte
          if (!r.floating) driver = physical
        }
      } else if (write) {
        target = device?.id ?? ''
        if (device?.model === 'RAM') memory[address] = data
        if (device?.model === 'ROM') kind = 'WR!'
      } else if (device) {
        driver = device.id
        data = memory[address]
      }
    } else if (pins & IORQ) {
      const port = address & 255
      kind = write ? 'OUT' : 'IN'
      const response = dynamic?.cycle(address, write ? data : undefined, true, false, cycles - resetCycles)
      if (response && !write && response.id) {
        driver = response.id
        data = response.byte
      }
      if (write) {
        const screen = screens.find((t) => t.port === port)
        screen?.write(data)
        target = screen?.id ?? response?.id ?? ''
      } else {
        const key = keyboards.find((k) => k.port === port || k.port + 1 === port)
        if (key) {
          if (driver !== 'Z') throw Error('Конфликт чтения ' + driver + ' и ' + key.id)
          driver = key.id
          data = port === key.port ? (key.keys.shift() ?? 0) : Number(key.keys.length > 0)
        }
      }
    }
    driven = driver !== 'Z'
    if (pins & HALT) return
    if (!warning && !(ack && dynamic?.display) && (driver === 'Z' || (write && !target) || kind === 'WR!'))
      warning =
        'PC ' +
        hex(pc) +
        ' · ' +
        kind +
        ' ' +
        hex(address) +
        ' · ' +
        (driver === 'Z' ? 'D = Z → FF' : kind === 'WR!' ? 'запись в ПЗУ запрещена' : 'нет получателя')
    trace[cursor] = { cycle: cycles, pc, kind, address, data, driver, target }
    cursor = (cursor + 1) % 192
  }
  tick() // initial M1, before the first opcode executes
  return {
    hz,
    key(id: string, value: number) {
      if (dynamic?.key(id, !!value)) return
      const k = keyboards.find((k) => k.id === id)
      if (!k || k.keys.length >= 128) throw Error('Переполнение клавиатуры ' + id)
      k.keys.push(value)
    },
    advance(ticks: number, breakpoint?: number, instruction = false) {
      for (let i = 0; i < ticks; i++) {
        tick()
        if (pins < 0 && (instruction || pc === breakpoint)) return pc === breakpoint
      }
      if (instruction) throw Error('Не найдена граница инструкции Z80. Проверьте ПЗУ.')
      return false
    },
    state(address = 0x8000, analyze = false) {
      const probe = dynamic?.inspect(address)
      const regs = new Uint16Array(core.memory.buffer, core.registers(), 13)
      return {
        disk: dynamic?.disk?.state(cycles - resetCycles),
        audio: dynamic?.audio(cycles - resetCycles),
        picture: dynamic?.display
          ? dynamic.display.picture()
          : clock?.picture && (cycles - resetCycles) * clock.divide >= clock.channels[0].values.length
            ? clock.picture
            : undefined,
        waveform: analyze ? capture.read(cycles, resetCycles, hz) : undefined,
        pc,
        cycles,
        hz,
        halted: !!(pins & HALT),
        registers: regs.slice(),
        memory: probe?.block ?? memory.slice(),
        memoryBase: probe ? address : undefined,
        map: probe ? [...probe.map, ...map] : map,
        warning,
        trace: trace.slice(cursor).concat(trace.slice(0, cursor)),
        bus: pins & REFRESH ? 'RFSH · D = Z' : driven ? 'D = ' + hex(data, 2) : 'D = Z',
        terminals: screens.map((t) => ({ id: t.id, lines: t.lines.slice() })),
      }
    },
  }
}
export type RetroFrame = ReturnType<ReturnType<typeof computer>['state']>
