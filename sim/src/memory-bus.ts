import { diskController, type Medium } from '../../components/fdc'
import { scanner } from './scan'
import { ym2149 } from '../../components/ym2149'
import type { clockChain } from './clock-chain'
import { catalog } from './catalog'
import { binary, driveLine, flip, multiplex, mux153, nand8, registerBits, Z } from '../../components/ttl'
import { decode138 } from './bus-logic'
import { decode } from './resources'
import type { Project, Component } from './project'

export const banked = (c: Component) =>
  ['FDC', 'FLOPPY', 'TTL', 'MATRIX', 'KEMP', 'PSG', 'AUDIO', 'SCAN'].includes(c.model) ||
  c.part?.behavior.kind.endsWith('512x8')
type Line = { v: number; key: string; driver: string }
type Input = (key: string) => Line
const bus = (n: Input, key: string, width: number) => Array.from({ length: width }, (_, i) => n(key + i))
function read(lines: Line[], floating = false) {
  let x = 0
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l.v === Z && !floating) throw Error('Нет сигнала · ' + l.key + ' = Z')
    x |= (l.v === Z ? 1 : l.v) << i
  }
  return x
}
const hex = (n: number, width = 4) => n.toString(16).padStart(width, '0').toUpperCase()

// Compile the combinational cone once. Address/control paths, shared data lines
// and edge-triggered storage are evaluated separately for each CPU transaction.
export function memoryBus(
  p: Project,
  nets: Map<string, string>,
  cpu: Component,
  supply: Component,
  clock?: ReturnType<typeof clockChain>,
  media: (Medium | undefined)[] = [],
) {
  const lines = new Map<string, Line>()
  const pin =
    (c: Component): Input =>
    (role) => {
      const key = c.id + '.' + role
      const root = nets.get(key)
      if (!root) throw Error('Нет вывода ' + key)
      if (!lines.has(root)) lines.set(root, { v: Z, key, driver: '' })
      return lines.get(root)!
    }
  const n = pin(cpu)
  const addr = bus(n, 'a', 16),
    data = bus(n, 'd', 8)
  const [rd, wr, io, req, m1, clk, reset] = ['rd', 'wr', 'iorq', 'mreq', 'm1', 'clk', 'reset'].map(n)
  const plus = pin(supply)('p'),
    minus = pin(supply)('n')
  plus.v = 1
  minus.v = 0
  n('rfsh').v = 1
  const gates = new Map<Line, { ins: Line[]; run: () => void }>()
  const sources = new Set([plus, minus, ...addr, rd, wr, io, req, m1, clk, reset, n('rfsh')])
  const shared = new Set(data)
  const buffers: { from: Line; to: Line; oe: Line; name: string; invert: boolean; enable: number }[] = []
  const keys = new Map<string, (pressed: boolean) => void>()
  const registers: {
    q: Line
    nq?: Line
    d: Line
    clock: Line
    clear?: Line
    preset?: Line
    oe?: Line
    name: string
    prev: number
    value: number
    next: number
  }[] = []
  const chips = p.components
    .filter((c) => c.model === 'RAM' || c.model === 'ROM')
    .map((c) => {
      const at = pin(c),
        width = c.part!.behavior.kind.endsWith('512x8') ? 19 : 15
      const bytes = new Uint8Array(1 << width)
      if (c.model === 'ROM') {
        const image = p.resources.find((f) => f.id === c.firmware)
        if (!image) throw Error(c.id + ' · загрузите ПЗУ')
        bytes.fill(c.fill ?? 255)
        bytes.set(decode(image), c.imageOffset ?? 0)
      }
      const d = bus(at, 'd', 8)
      for (const l of d) shared.add(l)
      return {
        id: c.id,
        ram: c.model === 'RAM',
        bytes,
        a: bus(at, 'a', width),
        d,
        cs: at('cs'),
        oe: at('oe'),
        we: c.model === 'RAM' ? at('we') : plus,
        names: d.map((_, i) => c.id + '.D' + i),
      }
    })
  const outputs = new Map<Line, string>()
  function own(l: Line, key: string) {
    if (sources.has(l) || shared.has(l) || outputs.has(l))
      throw Error('Замыкание ' + key + ' и ' + (outputs.get(l) ?? l.key))
    outputs.set(l, key)
  }
  for (const c of p.components) {
    const at = pin(c),
      kind = c.part?.behavior.kind
    const name = (key: string) => c.id + '.' + key.toUpperCase()
    function gate(key: string, inputs: string[], fn: (...values: number[]) => number, allowsZ = false) {
      const out = at(key),
        ins = inputs.map(at)
      own(out, name(key))
      const [a, b, x, y, z, w, u, v] = ins
      gates.set(out, {
        ins,
        run: () => {
          out.v =
            !allowsZ && ins.some((l) => l.v === Z) ? Z : fn(a.v, b?.v, x?.v, y?.v, z?.v, w?.v, u?.v, v?.v)
        },
      })
    }
    if (kind && Object.hasOwn(binary, kind)) {
      for (let i = 1; i <= 4; i++) gate('y' + i, ['a' + i, 'b' + i], binary[kind as keyof typeof binary])
    } else if (kind === 'and3x3') {
      for (let i = 1; i <= 3; i++) gate('y' + i, ['a' + i, 'b' + i, 'c' + i], (a, b, c) => a & b & c)
    } else if (kind === 'nand8') {
      gate(
        'y',
        Array.from({ length: 8 }, (_, i) => 'a' + i),
        nand8,
        true,
      )
    } else if (kind === 'mux153') {
      for (let i = 0; i < 2; i++)
        gate(
          'y' + i,
          ['g' + i, 's0', 's1', ...Array.from({ length: 4 }, (_, j) => 'd' + (4 * i + j))],
          mux153,
          true,
        )
    } else if (kind === 'inv6') {
      for (let i = 1; i <= 6; i++) gate('y' + i, ['a' + i], (a) => 1 ^ a)
    } else if (kind === 'decoder138') {
      for (let i = 0; i < 8; i++)
        gate('y' + i, ['a', 'b', 'c', 'g1', 'g2a', 'g2b'], (a, b, c, g, u, v) =>
          Number(decode138(a, b, c, g, u, v) !== i),
        )
    } else if (kind === 'decoder155') {
      for (let j = 0; j < 8; j++) {
        const side = j < 4 ? '1' : '2'
        gate('y' + j, ['a', 'b', 'g' + side, 'c' + side], (a, b, g, c) =>
          Number(!!g || c !== Number(j < 4) || (a | (b << 1)) !== (j & 3)),
        )
      }
    } else if (kind === 'mux257') {
      for (let i = 0; i < 4; i++) gate('y' + i, ['oe', 's', 'a' + i, 'b' + i], multiplex, true)
    } else if (c.model === 'MATRIX') {
      const pressed = new Uint8Array(40)
      for (let i = 0; i < 40; i++)
        keys.set(c.id + '.' + i, (value) => {
          pressed[i] = Number(value)
        })
      for (let i = 0; i < 5; i++) {
        gate(
          'kd' + i,
          Array.from({ length: 8 }, (_, j) => 'ka' + j),
          (...rows) => {
            for (let j = 0; j < 8; j++) if (pressed[j * 5 + i] && rows[j] === 0) return 0
            return 1
          },
          true,
        )
      }
    } else if (c.model === 'KEMP') {
      catalog.KEMP.pins.forEach((role, i) => {
        const contact = at(role)
        own(contact, name(role))
        sources.add(contact)
        contact.v = 1
        keys.set(c.id + '.' + i, (value) => {
          contact.v = Number(!value)
        })
      })
    } else if (kind === 'buffer367' || kind === 'buffer244' || kind === 'buffer240' || kind === 'buffer241') {
      for (let i = 0; i < (kind === 'buffer367' ? 6 : 8); i++) {
        const from = at('a' + i),
          to = at('y' + i)
        shared.add(to)
        buffers.push({
          from,
          to,
          invert: kind === 'buffer240',
          enable: Number(kind === 'buffer241' && i >= 4),
          oe: at(i < 4 ? 'oe1' : 'oe2'),
          name: name('y' + i),
        })
      }
    } else if (kind && registerBits(kind)) {
      for (let i = 0; i < registerBits(kind); i++) {
        const dual = kind === 'dff74',
          suffix = dual ? String(i) : ''
        const q = at('q' + i),
          nq = dual || kind === 'reg175' ? at('nq' + i) : undefined
        const oe = kind === 'reg374' ? at('oe') : undefined
        if (oe) shared.add(q)
        else {
          own(q, name('q' + i))
          sources.add(q)
        }
        if (nq) {
          own(nq, name('nq' + i))
          sources.add(nq)
        }
        registers.push({
          q,
          nq,
          oe,
          d: at('d' + i),
          clock: at('clk' + suffix),
          clear: oe ? undefined : at('clr' + suffix),
          preset: dual ? at('pre' + i) : undefined,
          name: name('q' + i),
          prev: Z,
          value: 0,
          next: 0,
        })
      }
    } else if (c.model === 'IN') {
      const l = at('d')
      own(l, name('d'))
      sources.add(l)
      l.v = c.params.level
    } else if (c.model === 'NOT') gate('b', ['a'], (a) => 1 ^ a)
    else if (['AND', 'OR', 'XOR'].includes(c.model))
      gate('y', ['a', 'b'], (a, b) => (c.model === 'AND' ? a & b : c.model === 'OR' ? a | b : a ^ b))
  }
  const controller = p.components.find((c) => c.model === 'FDC')
  const drives = p.components.find((c) => c.model === 'FLOPPY')
  if (controller && drives) {
    for (const [part, keys] of [
      [controller, ['drq', 'intrq', 'hld', 'step', 'dir', 'wg', 'wd']],
      [drives, ['ip', 'tr00', 'wprt', 'raw', 'rclk', 'clk']],
    ] as const)
      for (const key of keys) {
        const l = pin(part)(key)
        own(l, part.id + '.' + key)
        sources.add(l)
        l.v = 0
      }
  }
  const scan = p.components.find((c) => c.model === 'SCAN')
  const video = scan && pin(scan)
  if (video && scan) {
    for (const role of catalog.SCAN.pins.slice(15)) {
      const l = video(role)
      own(l, scan.id + '.' + role)
      sources.add(l)
      l.v = Number(role === 'req' || role === 'int')
    }
  }
  for (const l of shared)
    if (sources.has(l) || outputs.has(l)) throw Error('Замыкание шины данных · ' + l.key)
  const steps: (() => void)[] = [],
    path = new Set<Line>()
  function visit(l: Line) {
    if (path.has(l)) throw Error('Комбинационный цикл · ' + l.key)
    if (sources.has(l)) return
    const g = gates.get(l)
    if (!g) return
    path.add(l)
    g.ins.forEach(visit)
    path.delete(l)
    sources.add(l)
    steps.push(g.run)
  }
  for (const chip of chips) [...chip.a, chip.cs, chip.oe, chip.we].forEach(visit)
  for (const r of registers) for (const l of [r.clock, r.preset, r.clear, r.oe, r.d]) if (l) visit(l)
  for (const b of buffers) {
    visit(b.oe)
    visit(b.from)
  }
  const border = video ? bus(video, 'border', 3) : []
  for (const l of border) {
    visit(l)
    if (!sources.has(l)) throw Error(l.key + ' · подключите вход цвета рамки')
  }
  const generator = p.components.find((c) => c.model === 'ZGEN')
  const sound = p.components
    .filter((c) => c.model === 'PSG')
    .map((c) => {
      const at = pin(c)
      const control = ['bdir', 'bc2', 'bc1', 'a8', 'a9'].map(at)
      for (const l of control) {
        visit(l)
        if (!sources.has(l)) throw Error(c.id + ' · плавает ' + l.key)
      }
      if (!generator || at('reset') !== reset) throw Error(c.id + ' · подключите /RESET к генератору')
      let inputHz = generator.params.frequency
      if (at('clk') !== pin(generator)('clk')) {
        const signal = clock?.channels.find((ch) => ch.wire === nets.get(c.id + '.clk'))
        if (!signal) throw Error(c.id + ' · подключите CLOCK к генератору или делителю')
        const a = signal.values
        const edges = Array.from(a.keys()).filter((i) => a[i] !== a[(i + a.length - 1) % a.length])
        const half = a.length / edges.length
        if (!edges.length || edges.some((v, i) => v !== edges[0] + i * half))
          throw Error(c.id + ' · нужен равномерный CLOCK')
        inputHz /= half
      }
      const sel = at('sel')
      if (sel !== plus && sel !== minus) throw Error(c.id + ' · соедините SEL с VCC или GND')
      const master = inputHz / (sel === plus ? 1 : 2)
      if (inputHz < 1e6 || master > 2e6)
        throw Error(c.id + ' · проверьте CLOCK (1–4 МГц, до 2 МГц при SEL=1)')
      const model = ym2149(master)
      const time = (cycle: number) => Math.floor((cycle * master) / (clock?.hz ?? generator.params.frequency))
      const pins = bus(at, 'd', 8)
      const names = pins.map((_, i) => c.id + '.DA' + i)
      const channels = ['outa', 'outb', 'outc'].map(at)
      channels.forEach((l, i) => own(l, c.id + '.OUT' + i))
      return {
        id: c.id,
        channels,
        run(cycle: number) {
          const [dir, bc2, bc1, a8, a9] = control
          if (control.some((l) => l.v === Z)) throw Error(c.id + ' · неопределённое управление')
          const mode = (dir.v << 2) | (bc2.v << 1) | bc1.v
          if (mode === 0 || mode === 2 || mode === 5) return ''
          const value = model.access(mode, mode === 3 ? 0 : read(pins), a8.v === 1 && a9.v === 0, time(cycle))
          if (value !== undefined) driveByte(pins, value, names)
          return mode === 3 && value === undefined ? '' : c.id
        },
        state: (cycle: number) => ({ id: c.id, ...model.snapshot(time(cycle)) }),
      }
    })
  function connectDisk(c: Component, station: Component) {
    const at = pin(c),
      slot = pin(station)
    const hz = clock?.hz ?? generator!.params.frequency
    const unitSelect = bus(slot, 'sel', 4)
    const side = slot('side')
    const [cs, we, re, mr, dden, hlt, ready] = ['cs', 'we', 're', 'mr', 'dden', 'hlt', 'ready'].map(at)
    const address = bus(at, 'a', 2),
      pins = bus(at, 'd', 8)
    const names = pins.map((_, j) => c.id + '.D' + j)
    const drq = at('drq'),
      irq = at('intrq'),
      head = at('hld')
    const model = diskController(media)
    for (const role of ['step', 'dir', 'wg', 'wd', 'hld', 'clk', 'rclk', 'raw', 'ip', 'tr00', 'wprt']) {
      const src = slot(role),
        dest = at(role)
      if (
        src !== dest &&
        !buffers.some((b) => b.from === src && b.to === dest && !b.invert && b.oe === minus && !b.enable)
      )
        throw Error(station.id + ' · проверьте ' + role.toUpperCase() + ' у ' + c.id)
    }
    if (at('test') !== plus) throw Error(c.id + ' · подключите /TEST к VCC')
    for (const l of [...unitSelect, side, cs, we, re, mr, dden, hlt, ready, ...address]) {
      visit(l)
      if (!sources.has(l)) throw Error(l.key + ' · нет источника сигнала дисковода')
    }
    function inputs() {
      const selected = read(unitSelect) ^ 15
      if (selected & (selected - 1)) throw Error(station.id + ' · одновременно выбраны несколько приводов')
      const unit = selected ? Math.log2(selected) : -1
      return { unit, side: side.v, ready: !!(ready.v && hlt.v && mr.v), double: dden.v === 0 }
    }
    function update() {
      drq.v = Number(model.drq)
      irq.v = Number(model.irq)
    }
    function sync(tick: number) {
      if (!mr.v) {
        model.reset()
        head.v = 0
      }
      const now = Math.floor((tick * 1e6) / hz)
      const drive = inputs()
      model.sync(now, drive)
      update()
      return { drive, now }
    }
    return {
      run(tick: number) {
        if (!cs.v && (!we.v || !re.v)) {
          if (!we.v && !re.v) throw Error(c.id + ' · одновременно /WE и /RE')
          if (!we.v && read(address) === 0) head.v = 1
        }
        const { now, drive } = sync(tick)
        if (cs.v || !mr.v || (we.v && re.v)) return ''
        const result = model.access(read(address), we.v ? undefined : read(pins), now, drive)
        if (result !== undefined) driveByte(pins, result, names)
        update()
        return c.id
      },
      state(tick: number) {
        const { drive } = sync(tick)
        return { id: station.id, ...model.state(drive) }
      },
    }
  }
  const disk = controller && drives && connectDisk(controller, drives)
  const meters = p.components
    .filter((c) => c.model === 'AUDIO')
    .map((c) => {
      const source = pin(c)('signal')
      const chip = sound.find((s) => s.channels.includes(source))
      if (chip)
        return {
          id: c.id,
          chip: chip.id,
          channel: chip.channels.indexOf(source),
          sample: undefined,
          tone: undefined,
        }
      const latch = registers.find((r) => !r.oe && r.q === source)
      if (!latch) throw Error(c.id + ' · подключите SIGNAL к OUT A, B, C или Q регистра без /OE')
      const [id, q] = latch.name.split('.')
      const rate = clock?.hz ?? generator!.params.frequency
      let level = latch.value,
        rise = -1,
        period = 0
      return {
        id: c.id,
        chip: id,
        channel: Number(q.slice(1)),
        sample(tick: number) {
          if (level === 0 && latch.value === 1) {
            if (rise >= 0) period = tick - rise
            rise = tick
          }
          level = latch.value
        },
        tone(tick: number) {
          const hz = period > 0 && tick - rise < 2 * period ? rate / period : 0
          return { hz, level, peak: hz ? 15 : 0, unsupported: '' }
        },
      }
    })
  function settle() {
    for (const r of registers) {
      if (!r.oe) r.q.v = r.value
      if (r.nq) r.nq.v = r.value === Z ? Z : 1 ^ r.value
    }
    for (const run of steps) run()
  }
  function capture() {
    let changed = ''
    for (const r of registers) {
      const clock = r.clock.v
      if (clock === Z || r.clear?.v === Z || r.preset?.v === Z)
        throw Error(r.name + ' · плавает CLK, /PRE или /CLR')
      r.next = flip(r.value, r.prev, clock, r.d.v, r.clear?.v, r.preset?.v)
      if (clock === 1 && !r.prev && !r.oe) {
        if (r.next === Z) throw Error(r.name + ' · D = Z при записи регистра')
        changed = r.name.split('.')[0]
      }
      r.prev = clock
    }
    for (const r of registers) r.value = r.next
    return changed
  }
  rd.v = wr.v = io.v = req.v = m1.v = clk.v = 1
  for (const l of addr) l.v = 0
  reset.v = 0
  settle()
  capture()
  reset.v = 1
  settle()
  capture()
  const cpuNames = data.map((_, i) => cpu.id + '.D' + i)
  function drive(l: Line, v: number, key: string) {
    if (v === Z) return
    l.driver = driveLine(l.driver, key)
    l.v = v
  }
  function driveByte(d: Line[], x: number, names: string[]) {
    for (let i = 0; i < 8; i++) drive(d[i], (x >> i) & 1, names[i])
  }
  for (const { oe, name } of [...buffers, ...registers]) {
    if (oe && !sources.has(oe)) throw Error(name + ' · нет источника /OE')
  }
  const buses = [...shared]
  function clear() {
    for (const l of buses) {
      l.driver = ''
      l.v = Z
    }
  }
  function driveBuffers() {
    for (const b of buffers)
      if (b.oe.v === b.enable) drive(b.to, b.from.v === Z ? Z : b.from.v ^ Number(b.invert), b.name)
  }
  function output() {
    for (const r of registers) if (r.oe?.v === 0) drive(r.q, r.value, r.name)
  }
  function setAddress(a: number) {
    for (let i = 0; i < 16; i++) addr[i].v = (a >> i) & 1
  }
  const latchInputs = new Set(registers.filter((r) => r.oe && data.includes(r.q)).map((r) => r.d))
  const cpuBus = new Set(data)
  const writer = new Set(buffers.filter((b) => cpuBus.has(b.from)).map((b) => b.to))
  const readers = new Set(buffers.filter((b) => cpuBus.has(b.to)).map((b) => b.from))
  const memory = chips.map((c) => ({
    ...c,
    direct: c.d.some((l) => cpuBus.has(l)),
    buffered: c.d.some((l) => readers.has(l)),
    latched: c.d.some((l) => latchInputs.has(l)),
    viaWrite: c.d.some((l) => writer.has(l)),
  }))
  function connectVideo(scan: Component, at: Input) {
    const wire = nets.get(scan.id + '.pclk')
    const pixel = clock?.channels.find((c) => c.wire === wire)
    if (
      !pixel ||
      !clock ||
      clock.divide % 2 ||
      pixel.values.some((v, i) => {
        const other = (i + clock.divide / 2) % pixel.values.length
        return v === pixel.values[other]
      }) ||
      pixel.values.filter((v, i) => v !== pixel.values[(i + 1) % pixel.values.length]).length *
        clock.divide !==
        2 * pixel.values.length
    )
      throw Error(scan.id + ' · нужен PCLK удвоенной частоты CPU')
    const monitor = p.components.find((c) => c.model === 'RGB')
    if (monitor && pin(monitor)('pclk') !== at('pclk'))
      throw Error(monitor.id + ' · проверьте PCLK от делителя')
    const select = at('sel'),
      request = at('req'),
      address = bus(at, 'v', 13),
      input = bus(at, 'd', 8)
    // Remember the physical pins sampled on the last video read at each address.
    // Debugging never issues extra video cycles or changes the page register.
    const device = new Array<string>(8192)
    const location = new Uint32Array(8192)
    const bytes = new Uint8Array(8192)
    function probe(a: number) {
      const offset = a & 8191
      if (!device[offset]) return
      return (
        scan.id +
        ' · V ' +
        hex(offset) +
        ' → ' +
        device[offset] +
        ':' +
        hex(location[offset], 5) +
        ' = ' +
        hex(bytes[offset], 2)
      )
    }
    function fetchVideo(offset: number) {
      select.v = 1
      request.v = 0
      for (let j = 0; j < 13; j++) address[j].v = (offset >> j) & 1
      clear()
      settle()
      for (const chip of memory) {
        if (chip.cs.v !== 0) continue
        if (chip.we.v !== 1) throw Error(chip.id + ' · /WE при видеочтении')
        if (chip.oe.v === 0) {
          device[offset] = chip.id
          location[offset] = read(chip.a)
          driveByte(chip.d, chip.bytes[location[offset]], chip.names)
        }
      }
      driveBuffers()
      output()
      const value = read(input)
      bytes[offset] = value
      select.v = 0
      request.v = 1
      clear()
      return value
    }
    return {
      probe,
      ...scanner(
        at,
        border,
        fetchVideo,
        2 * clock.hz,
        scan.params.frameLines,
        monitor && { id: monitor.id, input: pin(monitor) },
      ),
    }
  }
  const display = scan && video && connectVideo(scan, video)
  let last = ''
  function cycle(a: number, byte?: number, port = false, fetch = false, tick = 0) {
    const writing = byte !== undefined
    setAddress(a)
    io.v = Number(!port)
    req.v = Number(port)
    m1.v = Number(!fetch)
    rd.v = Number(writing)
    wr.v = Number(!writing)
    clk.v = 1
    clear()
    if (writing) driveByte(data, byte, cpuNames)
    settle()
    let selected: (typeof memory)[number] | undefined,
      offset = 0
    let pending: (typeof memory)[number] | undefined,
      pendingOffset = 0
    for (const chip of memory) {
      if (chip.cs.v === Z) throw Error(chip.id + ' · /CE = Z')
      if (chip.cs.v) continue
      if (chip.we.v === Z || chip.oe.v === Z) throw Error(chip.id + ' · /WE или /OE = Z')
      if (chip.we.v && chip.oe.v) continue
      const location = read(chip.a)
      if (!chip.we.v) {
        if (port || !writing) throw Error(chip.id + ' · /WE активен вне записи в память')
        if (pending) throw Error('Конфликт записи ' + pending.id + './WE и ' + chip.id + './WE')
        pending = chip
        pendingOffset = location
        if (!chip.direct && !chip.viaWrite) throw Error(chip.id + ' · нет пути записи от процессора')
      } else driveByte(chip.d, chip.bytes[location], chip.names)
      if (
        !chip.we.v ||
        chip.direct ||
        chip.buffered ||
        (chip.latched && registers.some((r) => r.oe?.v === 0 && chip.d.includes(r.d)))
      ) {
        selected = chip
        offset = location
      }
    }
    let peripheral = port && disk ? disk.run(tick) : ''
    driveBuffers()
    if (port) for (const chip of sound) peripheral = chip.run(tick) || peripheral
    let target = capture() || peripheral
    if (pending) {
      output()
      pending.bytes[pendingOffset] = read(pending.d)
    }
    // Trailing clock phase, while the read data is still present at the latch inputs.
    clk.v = 0
    settle()
    target = capture() || target
    if (!pending) output()
    const floating = !writing && data.some((l) => l.v === Z)
    const value = writing ? byte : read(data, true)
    rd.v = wr.v = io.v = req.v = m1.v = clk.v = 1
    settle()
    target = capture() || target
    if (port && writing) {
      settle()
      for (const meter of meters) meter.sample?.(tick)
    }
    const id = port
      ? writing
        ? target
        : (data.find((l) => l.driver)?.driver.split('.')[0] ?? '')
      : (selected?.id ?? '')
    if (port && target) last = hex(a) + 'h ← ' + hex(value, 2) + 'h · ' + target
    clear()
    return { id, offset, byte: value, floating, ram: selected?.ram }
  }
  function inspect(address: number) {
    // Probes must not clock registers, acknowledge I/O or change the page latch.
    const saved = registers.map((r) => [r.value, r.prev])
    function peek(a: number) {
      const r = cycle(a)
      registers.forEach((s, i) => {
        ;[s.value, s.prev] = saved[i]
      })
      return r
    }
    const map: string[] = [],
      seen = new Map<string, string>()
    if (last) map.push(last)
    for (const a of [0, 0x4000, 0x8000, 0xc000]) {
      const r = peek(a)
      const key = r.id + ':' + hex(r.offset, 5)
      // Determine the physical page from address pins, even if the offset bits
      // are interleaved with bank bits (e.g. a bank selector on SRAM A7).
      let varying = 0,
        linear = !r.floating
      const signature = [key]
      for (let i = 0; linear && i < 14; i++) {
        const bit = peek(a | (1 << i))
        const delta = bit.offset ^ r.offset
        if (bit.id !== r.id || bit.floating || !delta || delta & (delta - 1) || delta & varying)
          linear = false
        varying |= delta
        signature.push(String(bit.offset))
      }
      let page = 0
      for (let i = 18; i >= 0; i--) if (!(varying & (1 << i))) page = page * 2 + ((r.offset >> i) & 1)
      const sig = signature.join('/')
      const alias = seen.get(sig)
      map.push(
        hex(a) +
          ' → ' +
          (r.floating ? 'Z' : key + (linear ? ' · банк ' + page : '') + (alias ? ' · зеркало ' + alias : '')),
      )
      if (linear) seen.set(sig, hex(a))
    }
    const base = Number.isInteger(address) && address >= 0 && address <= 65535 ? address : 0
    const block = new Uint8Array(Math.min(32, 65536 - base))
    for (let i = 0; i < block.length; i++) {
      const r = peek(base + i)
      block[i] = r.byte
      if (!i) map.push('Щуп ' + hex(base) + ' → ' + (r.floating ? 'Z' : r.id + ':' + hex(r.offset, 5)))
    }
    settle()
    const videoRead = display?.probe(base)
    if (videoRead) map.push(videoRead)
    return { block, map }
  }
  return {
    display,
    disk,
    cycle,
    inspect,
    key(id: string, pressed: boolean) {
      const change = keys.get(id)
      if (!change) return false
      change(pressed)
      return true
    },
    audio: (tick: number) => ({
      chips: sound.map((chip) => chip.state(tick)),
      meters: meters.map(({ id, chip, channel, tone }) => ({ id, chip, channel, tone: tone?.(tick) })),
    }),
  }
}
