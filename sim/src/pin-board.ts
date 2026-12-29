import { isCounter } from '../../components/ttl'
import { clockChain } from './clock-chain'
import { memoryLines, roles, type Part } from '../../components/part'
import { catalog, pinBoard, standaloneGate } from './catalog'
import { Problem, type Component, type Project } from './project'

import { banked, memoryBus } from './memory-bus'
import { busGates, busLogic } from './bus-logic'
export { decode138 } from './bus-logic'
type Ratings = Part['ratings']

// First opcode fetch: address from T1 rising, /MREQ and /RD from T1 falling,
// sample at T3 rising. Check the three parallel paths separately.
function readTiming(cpu: Ratings, cs: number, mem: Ratings, hz: number) {
  const t = 1e9 / hz
  const address = cpu.addressNs ?? NaN
  const read = t / 2 + (cpu.readNs ?? NaN)
  const paths = [address + (mem.accessNs ?? NaN), cs + (mem.selectNs ?? NaN), read + (mem.enableNs ?? NaN)]
  const latest = Math.max(...paths)
  const margin = 2 * t - (cpu.setupNs ?? NaN) - latest
  if (!Number.isFinite(margin)) return
  return { margin, path: ['A', '/CE', '/OE'][paths.indexOf(latest)] }
}

export function resolvePinBoard(p: Project, nets: Map<string, string>) {
  const parts = (model: string) => p.components.filter((c) => c.model === model)
  const first = p.components.find((c) => pinBoard.includes(c.model) && !standaloneGate(c))
  if (!first) return
  const issues: Problem[] = []
  const owners: (Component | undefined)[] = new Array(65536)
  const selects = new Map<string, string>()
  const report: string[] = []
  const fail = (c: Component, text: string, code = 'error') =>
    issues.push(
      new Problem(
        code,
        (code === 'error' ? 'Ошибка' : 'Ограничение модели') + ' · ' + c.id + ' · ' + text,
        c.id,
      ),
    )
  const net = (c: Component, key: string) => nets.get(c.id + '.' + key)!
  const one = (model: string, name: string) => {
    const devices = parts(model)
    if (devices.length !== 1) fail(devices[0] ?? first, 'требуется один ' + name)
    return devices[0]
  }
  const cpu = one('ZCPU', 'процессор Z80 с отдельными выводами')
  const clock = one('ZGEN', 'генератор CLK и /RESET')
  const disk = parts('FDC')[0]
  const dualSupply = disk?.part?.behavior.ports.vdd
  const supply = dualSupply
    ? parts('V').find((s) => net(s, 'p') === net(disk, 'vcc'))
    : one('V', 'источник постоянного напряжения')
  if (dualSupply) {
    const aux = parts('V').find((s) => net(s, 'p') === net(disk, 'vdd'))
    if (
      !supply ||
      !aux ||
      parts('V').length !== 2 ||
      aux === supply ||
      aux.params.value !== 12 ||
      net(aux, 'n') !== net(supply, 'n') ||
      net(aux, 'p') === net(supply, 'n')
    )
      fail(disk, 'подключите отдельные VCC 5 В и VDD 12 В с общей землёй')
    else if ([...nets.values()].filter((w) => w === net(aux, 'p')).length !== 2)
      fail(disk, 'подключите 12 В только к VDD')
  }
  if (disk || parts('FLOPPY').length) {
    one('FDC', 'контроллер дисковода')
    one('FLOPPY', 'стенд дисководов')
    if (disk)
      for (const pin of ['nc1', 'nc40']) {
        if (
          disk.part?.behavior.ports[pin] &&
          [...nets.values()].filter((w) => w === net(disk, pin)).length > 1
        )
          fail(disk, 'оставьте ' + pin.toUpperCase() + ' свободным')
      }
  }
  let hz = clock?.params.frequency
  const resetCycles = clock?.params.resetCycles
  const dynamic = p.components.some((c) => banked(c) && !isCounter(c.part?.behavior.kind))
  const result = {
    issues,
    owners,
    selects,
    report,
    hz,
    resetCycles,
    dynamic,
    probes: undefined as ReturnType<ReturnType<typeof busLogic>['probes']> | undefined,
    clock: undefined as ReturnType<typeof clockChain> | undefined,
  }
  const terminals = parts('ZIO')
  if (terminals.length > 1) fail(terminals[1], 'допускается одна консоль')
  for (const c of p.components) {
    if (['V', 'PWR', 'G', ...pinBoard, ...busGates].includes(c.model)) continue
    if (!c.part || !['ROM', 'RAM'].includes(c.model))
      fail(c, 'используйте микросхемы с отдельными выводами и приборы Z80')
  }
  if (!cpu || !clock || !supply) return result
  const high = net(supply, 'p'),
    low = net(supply, 'n')
  if (high === low) fail(supply, 'короткое замыкание источника')
  for (const c of [...parts('G'), ...parts('PWR')]) {
    if (c.model === 'G' ? net(c, 'g') !== low : net(c, 'p') !== high)
      fail(c, 'проверьте шину питания источника')
  }
  function expect(c: Component, role: string, target: string, signal: string) {
    if (net(c, role) === target) return
    const n = c.part?.behavior.ports[role]
    const pin = c.part?.package.pins.find((q) => q.number === n)
    fail(c, (pin ? '№' + n + ' ' + pin.label : role.toUpperCase()) + ' → подключите ' + signal)
  }
  const monitors = parts('RGB')
  if (monitors.length > 1) fail(monitors[1], 'допускается один RGB-монитор')
  const scans = parts('SCAN')
  if (scans.length > 1) fail(scans[1], 'допускается один контроллер развёртки')
  if (scans.length || monitors.length || p.components.some((c) => isCounter(c.part?.behavior.kind))) {
    try {
      const chain = clockChain(p, nets, clock, cpu, high, low, dynamic)
      result.clock = chain
      result.hz = hz = chain.hz
      report.push(
        'Генератор ' + clock.params.frequency + ' Гц ÷ ' + chain.divide + ' · делитель без задержек',
      )
    } catch (error) {
      fail(clock, (error as Error).message)
      return result
    }
  } else expect(cpu, 'clk', net(clock, 'clk'), 'CLK')
  const ratings = cpu.part!.ratings
  if (!ratings.maxHz) fail(cpu, 'не указана предельная частота', dynamic ? 'limit' : 'error')
  else if (hz > ratings.maxHz) fail(clock, 'частота выше ' + ratings.maxHz + ' Гц для ' + cpu.part!.marking)
  if (resetCycles < 3) fail(clock, '/RESET должен удерживаться минимум 3 такта')
  expect(cpu, 'reset', net(clock, 'reset'), '/RESET')
  for (const k of ['busreq', 'wait', 'nmi']) expect(cpu, k, high, 'VCC')
  const reserved = new Map([
    [high, 'VCC'],
    [low, 'GND'],
  ])
  function unique(c: Component, k: string) {
    const wire = net(c, k),
      key = c.id + '.' + k.toUpperCase()
    const other = reserved.get(wire)
    if (other) fail(c, 'замыкание ' + key + ' и ' + other)
    else reserved.set(wire, key)
  }
  for (const key of roles.z80cpu) {
    if (['vcc', 'gnd', 'busreq', 'wait', 'nmi', 'clk', 'reset', 'int'].includes(key)) continue
    unique(cpu, key)
  }
  unique(clock, 'clk')
  unique(clock, 'reset')
  if (scans.length) {
    const scan = scans[0]
    expect(scan, 'vcc', high, 'VCC')
    expect(scan, 'gnd', low, 'GND')
    expect(scan, 'reset', net(clock, 'reset'), '/RESET')
    expect(cpu, 'int', net(scan, 'int'), '/INT от ' + scan.id)
    unique(scan, 'int')
    if (terminals.length) fail(scan, 'конфликт /INT консоли и развёртки')
  } else if (!terminals.length) expect(cpu, 'int', high, 'VCC или /INT консоли')
  for (const io of terminals) {
    for (const k of catalog.ZIO.pins) expect(io, k, net(cpu, k), cpu.id + '.' + k.toUpperCase())
    unique(io, 'int')
    if ([io.params.port, io.params.port + 1].includes(io.params.outputPort))
      fail(io, 'перекрытие портов консоли')
  }
  if (dynamic) {
    for (const c of parts('ROM')) {
      expect(c, c.part?.behavior.ports.vpp ? 'vpp' : 'we', high, 'VCC для чтения')
      if (!c.firmware) fail(c, 'загрузите образ BIN')
    }
    if (!issues.some((i) => i.code === 'error')) {
      try {
        const mapped = memoryBus(p, nets, cpu, supply, result.clock)
        const first = mapped.cycle(0, undefined, false, true)
        if (!first.id || first.ram || first.floating) fail(cpu, 'по адресу сброса 0000h нет ПЗУ или D = Z')
        mapped.inspect(0)
      } catch (error) {
        fail(cpu, (error as Error).message)
      }
    }
    report.push('Логические фазы · без расчёта задержек')
    return result
  }
  const logic = busLogic(cpu, p.components, hz, net, high, low, unique, fail)
  const chips = [...parts('ROM'), ...parts('RAM')]
    .filter((c) => c.part)
    .map((c) => {
      for (const k of memoryLines) expect(c, k, net(cpu, k), cpu.id + '.' + k.toUpperCase())
      expect(c, 'oe', net(cpu, 'rd'), '/RD')
      if (c.model === 'RAM') expect(c, 'we', net(cpu, 'wr'), '/WR')
      else {
        expect(c, c.part!.behavior.ports.vpp ? 'vpp' : 'we', high, 'VCC для чтения')
        if (!c.firmware) fail(c, 'загрузите образ BIN')
      }
      const cs = logic.resolve(c, 'cs')
      const timing = readTiming(ratings, cs.at, c.part!.ratings, hz)
      if (!timing) fail(c, 'не хватает данных для проверки времени чтения M1', 'limit')
      else {
        const info = 'M1 ' + timing.path + ' · запас ' + timing.margin.toFixed(1) + ' нс'
        report.push(c.id + ' · ' + info)
        if (timing.margin < 0) fail(c, info + ' · снизьте частоту CLK')
      }
      return { c, cs, used: false, reads: 0 }
    })
  if (!parts('ROM').length) fail(cpu, 'нужно ПЗУ в области сброса 0000h')
  if (issues.some((i) => i.code === 'error')) return result
  // Pure combinational circuits can be resolved once on power-up. Include every address,
  // not just the first byte of each apparent window, and check I/O and fetch separately.
  for (let base = 0; base < 65536; base += 32) {
    logic.evaluate(base, 'read')
    for (const chip of chips) {
      const { cs, c } = chip
      chip.reads = cs.bits
      let active = ~cs.bits
      while (active) {
        const address = base + 31 - Math.clz32(active & -active)
        active &= active - 1
        const owner = owners[address]
        if (owner) {
          fail(
            c,
            'конфликт драйверов D с ' +
              owner.id +
              ' · ' +
              cs.name +
              ' · ' +
              address.toString(16).padStart(4, '0') +
              'h',
          )
          return result
        }
        if (address >= 32768 && owners[address - 32768] === c) {
          fail(c, cs.name + ' · повтор адреса внутри памяти, проверьте A15')
          return result
        }
        owners[address] = c
        chip.used = true
      }
    }
    for (const cycle of ['fetch', 'write', 'in', 'out', 'ack'] as const) {
      logic.evaluate(base, cycle)
      for (const { c, cs, reads } of chips) {
        if (cycle === 'fetch' || cycle === 'write') {
          if (cs.bits !== reads) {
            fail(c, cs.name + ' · разный выбор /CE при M1, чтении и записи')
            return result
          }
        } else if (cs.bits !== -1) {
          fail(c, cs.name + ' активен вне /MREQ · возможен конфликт при вводе-выводе')
          return result
        }
      }
    }
  }
  for (const { c, cs, used } of chips) {
    selects.set(c.id, cs.name)
    if (!used) fail(c, cs.name + ' · /CE неактивен во всём адресном пространстве')
  }
  result.probes = logic.probes()
  if (owners[0]?.model !== 'ROM') fail(cpu, 'по адресу сброса 0000h нет ПЗУ. Проверьте /CE и A15')
  fail(cpu, 'проверка чтения M1 при скважности 2, без расчёта фронтов, нагрузки и времени записи', 'limit')
  return result
}
