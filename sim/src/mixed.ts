import { hdlLines } from './hdl'
import { ports as pinsOfPart } from './parts'
import { catalog, digital, gateModels } from './catalog'
import { pinsOf, blank, Problem, type Project, type Component } from './project'
export function logicNets(p: Project, net: (key: string) => string) {
  const analog = new Set(['0']),
    digitalNodes = new Set<string>(),
    drivers = new Set<string>()
  for (const c of p.components) {
    for (const pin of pinsOf(p, c)) {
      const n = net(c.id + '.' + pin)
      if (digital(c.model, pin)) {
        digitalNodes.add(n)
        if (
          c.model === 'HDL'
            ? pin.startsWith('q')
            : c.model === 'NAND4' || c.model === 'TTL'
              ? pin.startsWith('y')
              : c.model !== 'OUT' && pin === catalog[c.model].pins.at(-1)
        ) {
          if (drivers.has(n)) throw new Problem('drivers', 'Два цифровых выхода в одной цепи', c.id)
          drivers.add(n)
        }
      } else analog.add(n)
      if (digitalNodes.has(n) && analog.has(n))
        throw new Problem(
          'bridge',
          'Для перехода между логикой и аналоговой цепью добавьте ADC или DAC.',
          c.id,
        )
    }
  }
  for (const n of digitalNodes)
    if (!drivers.has(n)) throw new Problem('driver', 'Цифровая линия без источника')
  return digitalNodes
}
export function generate(c: Component, n: number, pins: string[], state?: Record<string, number>) {
  const a = c.params,
    m = c.model,
    [x, y, z] = pins
  const model = 'dm' + n,
    out = 'internal' + n,
    k = 'A' + n
  const delay = 'rise_delay=' + a.delay + ' fall_delay=' + a.delay
  switch (m) {
    case 'HDL':
      return hdlLines(c.hdl!, c.id, n, pins, state)
    case 'TTL': {
      const part = c.part!,
        kind = part.behavior.kind
      const { riseNs, fallNs } = part.ratings
      if (!riseNs || !fallNs)
        throw new Problem('delay', part.marking + ' · для расчёта нужны обе задержки выхода', c.id)
      const mode = gateModels[kind as keyof typeof gateModels]
      const roles = pinsOfPart(part)
      const port = (role: string) => pins[roles.indexOf(role)]
      const outputs = roles.filter((role) => role.startsWith('y'))
      return [
        '.model ' + model + ' d_' + mode + '(rise_delay=' + riseNs + 'n fall_delay=' + fallNs + 'n)',
        ...outputs.map((role, i) => {
          const index = role.slice(1)
          const inputs =
            kind === 'nand8'
              ? roles.filter((r) => r.startsWith('a'))
              : ['a', 'b', 'c'].map((r) => r + index).filter((r) => roles.includes(r))
          const arg = mode === 'inverter' ? port(inputs[0]) : '[' + inputs.map(port).join(' ') + ']'
          return k + 'g' + i + ' ' + arg + ' ' + port(role) + ' ' + model
        }),
      ]
    }
    case 'NAND4': {
      const r = c.part!.ratings
      return [
        '.model ' + model + ' d_nand(rise_delay=' + r.riseNs + 'n fall_delay=' + r.fallNs + 'n)',
        ...[0, 3, 6, 9].map(
          (i) => k + 'g' + i + ' [' + pins[i] + ' ' + pins[i + 1] + '] ' + pins[i + 2] + ' ' + model,
        ),
      ]
    }
    case 'OUT':
      return []
    case 'BTN':
    case 'IN':
    case 'CLK': {
      if ((![0, 1].includes(a.level) && m === 'IN') || (m === 'CLK' && (a.start < 0 || a.frequency > 1e7)))
        throw new Problem('logic', 'Недопустимый сигнал', c.id)
      const before = state?.[c.id] ?? a.level ?? 0
      const after = state?.['next:' + c.id] ?? before
      const elapsed = state?.['@time'] ?? 0
      const start =
        elapsed <= a.start
          ? a.start - elapsed
          : (((a.start - elapsed) % (1 / a.frequency)) + 1 / a.frequency) % (1 / a.frequency)
      const v =
        m !== 'CLK'
          ? before === after
            ? 5 * after
            : 'PWL(0 ' + before * 5 + ' 10u ' + before * 5 + ' 10.001u ' + after * 5 + ')'
          : 'PULSE(0 5 ' + start + ' 1n 1n ' + 0.5 / a.frequency + ' ' + 1 / a.frequency + ')'
      return [
        'Vlogic' + n + ' ' + out + ' 0 ' + v,
        k + ' [' + out + '] [' + x + '] ' + model,
        '.model ' + model + ' adc_bridge(in_low=2 in_high=3)',
      ]
    }
    case 'ADC':
      if (a.low >= a.high) throw new Problem('threshold', 'Верхний порог должен быть выше нижнего', c.id)
      return [
        k + ' [' + x + '] [' + y + '] ' + model,
        '.model ' + model + ' adc_bridge(in_low=' + a.low + ' in_high=' + a.high + ')',
      ]
    case 'DAC':
      if (a.resistance <= 0) throw new Problem('resistance', 'Задайте положительное сопротивление', c.id)
      return [
        k + ' [' + x + '] [' + out + '] ' + model,
        '.model ' +
          model +
          ' dac_bridge(out_low=0 out_high=' +
          a.value +
          ' t_rise=' +
          a.edge +
          ' t_fall=' +
          a.edge +
          ')',
        'Rout' + n + ' ' + out + ' ' + y + ' ' + a.resistance,
      ]
    case 'FF':
      return [
        k + ' ' + x + ' ' + y + ' NULL NULL ' + z + ' NULL ' + model,
        '.model ' + model + ' d_dff(ic=' + (state?.[c.id] ?? 0) + ' clk_delay=' + a.delay + ' ' + delay + ')',
      ]
    case 'NOT':
      return [k + ' ' + x + ' ' + y + ' ' + model, '.model ' + model + ' d_inverter(' + delay + ')']
    default:
      return [
        k + ' [' + x + ' ' + y + '] ' + z + ' ' + model,
        '.model ' + model + ' d_' + m.toLowerCase() + '(' + delay + ')',
      ]
  }
}
export function mixedExample(mixed: boolean) {
  const p = blank(mixed ? 'Порог и D-триггер' : 'Логика · XOR')
  function add(id: string, model: string, x: number, y: number, turn = 0, value?: number) {
    const params = { ...catalog[model].defaults }
    if (value !== undefined) params.value = value
    p.components.push({ id, model, x, y, turn, params })
  }
  function wire(a: string, b: string, ...bends: [number, number][]) {
    p.wires.push({ id: 'W' + (p.wires.length + 1), a, b, bends: bends.map(([x, y]) => ({ x, y })) })
  }
  p.experiments[0] = { mode: 'tran', step: 1e-6, start: 0, stop: 0.003, source: null }
  if (mixed) {
    add('V1', 'V', -300, 0, 1)
    add('R1', 'R', -240, -100)
    add('C1', 'C', -160, 0, 1)
    add('ADC1', 'ADC', -80, -100)
    add('FF1', 'FF', 40, -80)
    add('CLK1', 'CLK', -20, 40)
    add('DAC1', 'DAC', 180, -80)
    add('R2', 'R', 280, 20, 1, 900)
    add('G1', 'G', 40, 120)
    wire('V1.p', 'R1.a', [-300, -100])
    wire('R1.b', 'C1.a', [-160, -100])
    wire('C1.a', 'ADC1.a', [-160, -100])
    wire('ADC1.b', 'FF1.d')
    wire('CLK1.d', 'FF1.clk', [20, -20], [0, -20])
    wire('FF1.q', 'DAC1.a')
    wire('DAC1.b', 'R2.a', [280, -80])
    wire('V1.n', 'G1.g', [-300, 120])
    wire('C1.b', 'G1.g', [-160, 120])
    wire('R2.b', 'G1.g', [280, 120])
    p.probes.push(
      { id: 'A', at: 'C1.a', reference: null, quantity: 'V' },
      { id: 'B', at: 'R2.a', reference: null, quantity: 'V' },
    )
  } else {
    add('IN1', 'IN', -180, -60)
    add('CLK1', 'CLK', -180, 60)
    add('XOR1', 'XOR', 0, 0)
    add('OUT1', 'OUT', 180, 0, 2)
    wire('IN1.d', 'XOR1.a', [-100, -60], [-100, -20])
    wire('CLK1.d', 'XOR1.b', [-100, 60], [-100, 20])
    wire('XOR1.y', 'OUT1.d')
    p.probes.push(
      { id: 'A', at: 'OUT1.d', reference: null, quantity: 'logic' },
      { id: 'B', at: 'CLK1.d', reference: null, quantity: 'logic' },
    )
  }
  return p
}
