import { raster, rgbPins } from './rgb'
import { count, isCounter } from '../../components/ttl'
import { roleOf } from '../../components/part'
import type { Component, Project } from './project'

// Only the independent divider between ZGEN and the processor is periodic.
// Never substitute a constant frequency for a clock gated by CPU or memory nets.
export function clockChain(
  p: Project,
  nets: Map<string, string>,
  generator: Component,
  cpu: Component,
  high: string,
  low: string,
  dynamic: boolean,
) {
  const net = (c: Component, k: string) => nets.get(c.id + '.' + k)!
  const source = net(generator, 'clk'),
    reset = net(generator, 'reset'),
    target = net(cpu, 'clk')
  const hz = generator.params.frequency
  const levels = new Map([
    [high, 1],
    [low, 0],
    [source, 0],
    [reset, 1],
  ])
  const outputs = new Map<string, string>()
  const devices = p.components.flatMap((c) => {
    const kind = c.part?.behavior.kind
    if (!isCounter(kind)) return []
    const pins = new Map<string, string>()
    for (const pin of c.part!.package.pins) {
      const role = roleOf(c.part!, pin.number),
        wire = net(c, role)
      pins.set(role, wire)
      if (pin.direction === 'output') {
        if (levels.has(wire)) throw Error(c.id + '.' + pin.label + ' · конфликт выходов')
        outputs.set(wire, c.id + '.' + pin.label)
        levels.set(wire, 0)
      }
    }
    const input = (key: string) => {
      const value = levels.get(pins.get(key)!)
      if (value === undefined)
        throw Error(c.id + '.' + key.toUpperCase() + ' · нет сигнала тактирования или уровня')
      return value
    }
    const set = (key: string, value: number) => levels.set(pins.get(key)!, value)
    return [{ c, kind, input, set, q: 0, prev: -1 }]
  })
  const clockInputs = new Set(
    p.components
      .filter((c) => c.model === 'PSG' || c.model === 'SCAN')
      .map((c) => c.id + (c.model === 'SCAN' ? '.pclk' : '.clk')),
  )
  const monitor = p.components.find((c) => c.model === 'RGB')
  if (target !== source && !outputs.has(target)) throw Error('Подключите CLK процессора к выходу делителя')
  for (const c of p.components) {
    if (c.model !== 'IN') continue
    const wire = net(c, 'd')
    if (levels.has(wire)) throw Error(c.id + ' · конфликт выхода с цепью тактирования')
    levels.set(wire, c.params.level)
  }
  for (const [key, wire] of nets) {
    if (
      !outputs.has(wire) ||
      clockInputs.has(key) ||
      key === cpu.id + '.clk' ||
      // The dynamic bus exposes both phases of CPU CLK to the external gates.
      (dynamic &&
        wire === target &&
        p.components.some(
          (c) =>
            ['TTL', 'NAND4', 'DEC138'].includes(c.model) &&
            !isCounter(c.part?.behavior.kind) &&
            key.startsWith(c.id + '.'),
        )) ||
      (monitor && key.startsWith(monitor.id + '.'))
    )
      continue
    if (!devices.some((d) => key.startsWith(d.c.id + '.')))
      throw Error(outputs.get(wire) + ' → ' + key + ' · выход делителя поддерживается в цепях CLK, PSG и RGB')
  }
  for (const d of devices)
    for (const pin of d.c.part!.package.pins)
      if (pin.direction === 'input') d.input(roleOf(d.c.part!, pin.number))
  function settle() {
    for (let i = 0; i < devices.length * 4 + 4; i++) {
      const values = devices.map((d) => count(d.kind, d.q, d.prev, d.input))
      let changed = false
      devices.forEach((d, j) => {
        const { clock, next } = values[j]
        d.prev = clock
        if (next !== d.q) changed = true
        d.q = next
        for (let bit = 0; bit < 4; bit++) d.set('q' + bit, (next >> bit) & 1)
      })
      // Carry and borrow are combinational. Evaluate them after all Q outputs.
      for (const d of devices) {
        const drive = (key: string, v: number) => {
          if (d.input(key) !== v) changed = true
          d.set(key, v)
        }
        if (d.kind === 'count193') {
          drive('co', Number(d.q !== 15 || d.input('up') !== 0))
          drive('bo', Number(d.q !== 0 || d.input('down') !== 0))
        }
        if (d.kind === 'count161') drive('rco', Number(d.q === 15 && d.input('ent') === 1))
      }
      if (!changed) return
    }
    throw Error('Неустойчивая обратная связь счётчиков')
  }
  settle()
  const states = new Map<string, number>()
  const edges: number[] = []
  // The repeated waveform is indexed by the processor tick, independent of worker block size.
  const signals = [source, ...outputs.keys()]
  const samples = signals.map(() => new Uint8Array(8192 * 2))
  const labels = new Map(p.labels.filter((l) => l.at).map((l) => [nets.get(l.at!), l.text]))
  let previous = levels.get(target)!
  for (let t = 0; t <= 8192; t++) {
    const state = devices.map((d) => d.q.toString(16)).join('')
    const start = states.get(state)
    if (start !== undefined) {
      const period = (t - start) * 2
      const transitions = edges.filter((v) => v >= start * 2)
      if (!transitions.length) throw Error('Нет фронтов CLK · проверьте сброс, разрешение и входы счётчика')
      // M1 timing assumes equal high and low intervals. One time unit is half a generator cycle.
      const divide = period / transitions.length
      for (let j = 0; j < transitions.length; j++) {
        const a = transitions[j],
          b = transitions[j + 1] ?? transitions[0] + period
        if (b - a !== divide) throw Error('Для CLK нужен равномерный сигнал с заполнением 50 %')
      }
      const origin = transitions.find((edge) => samples[signals.indexOf(target)][edge] === 1)!
      const channels = signals.map((wire, i) => {
        const id = outputs.get(wire) ?? generator.id + '.CLK'
        return {
          id,
          wire,
          name: labels.has(wire) ? labels.get(wire) + ' · ' + id : id,
          values: samples[i].slice(start * 2, t * 2),
        }
      })
      const video =
        monitor && !p.components.some((c) => c.model === 'SCAN')
          ? rgbPins.map((pin) => {
              const wire = net(monitor, pin)
              const signal = channels[signals.indexOf(wire)]
              const id = monitor.id + '.' + pin.toUpperCase()
              const values = signal
                ? Int8Array.from(signal.values)
                : new Int8Array(period).fill(levels.get(wire) ?? -1)
              return { id, name: labels.has(wire) ? id + ' · ' + labels.get(wire) : id, values }
            })
          : undefined
      const picture =
        monitor &&
        video &&
        raster(
          monitor.id,
          video.map((c) => c.values),
          2 * hz,
        )
      return { hz: hz / divide, divide, origin: origin - start * 2, channels, video, picture }
    }
    states.set(state, t)
    for (const level of [1, 0]) {
      levels.set(source, level)
      settle()
      for (let i = 0; i < signals.length; i++) samples[i][t * 2 + 1 - level] = levels.get(signals[i])!
      const v = levels.get(target)!
      if (v !== previous) edges.push(t * 2 + 1 - level)
      previous = v
    }
  }
  throw Error('Период делителя превышает 8192 такта источника')
}
