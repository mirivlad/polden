import { rgbPins } from './rgb'
import type { Component, Project } from './project'
import type { resolvePinBoard } from './pin-board'
type Board = NonNullable<ReturnType<typeof resolvePinBoard>>

const capacity = 128
const controls = ['M1', 'MREQ', 'IORQ', 'RD', 'WR', 'HALT', 'RFSH']
export type Channel = { id: string; name: string; values: Int32Array | Int8Array; digits: number }
export type Waveform = {
  channels: Channel[]
  video?: string[]
  step: number
  end: number
  cycles: number
  divide: number
}

// CPU bus pins are sampled once per T-state. The separate divider is resolved
// on both generator edges. No memory probes or extra core ticks during readout.
export function logicCapture(
  p: Project,
  nets: Map<string, string>,
  cpu: Component,
  clock?: Board['clock'],
  probes?: Board['probes'],
  monitor?: { id: string; history: Int8Array[] },
) {
  const words = new Int32Array(capacity),
    bytes = new Int16Array(capacity),
    irq = new Uint8Array(capacity)
  const labels = new Map(p.labels.filter((l) => l.at).map((l) => [nets.get(l.at!), l.text]))
  const divide = clock?.divide ?? 1
  const perTick = 2 * divide
  function name(role: string) {
    const pin = role.replace('/', '').toLowerCase()
    const label = labels.get(nets.get(cpu.id + '.' + pin))
    return label && label !== role && label !== role.slice(1) ? role + ' · ' + label : role
  }
  return {
    record(t: number, pins: number, value: number, interrupt: boolean) {
      const i = t % capacity
      words[i] = pins
      bytes[i] = value
      irq[i] = Number(!interrupt)
    },
    read(cycles: number, reset: number, hz: number): Waveform {
      const end = (cycles - reset) * perTick
      const length = Math.min(end, 2 * capacity)
      const channels: Channel[] = []
      function add(id: string, title: string, get: (i: number, t: number) => number, digits = 0) {
        const values = new Int32Array(length)
        for (let j = 0; j < length; j++) {
          const t = end - length + j
          values[j] = get((reset + 1 + Math.floor(t / perTick)) % capacity, t)
        }
        channels.push({ id, name: title, values, digits })
      }
      add('CLK', name('CLK'), (_, t) => Number(t % perTick < divide))
      if (clock)
        for (const c of clock.channels)
          add(c.id, c.name, (_, t) => c.values[(clock.origin + t) % c.values.length])
      // A video frame is longer than the CPU history. Preserve two complete
      // divider periods on the seven monitor inputs for sync measurements.
      if (clock?.video)
        for (const c of clock.video) {
          const size = Math.min(end, 2 * c.values.length)
          const values = new Int8Array(size)
          for (let i = 0; i < size; i++)
            values[i] = c.values[(clock.origin + end - size + i) % c.values.length]
          channels.push({ id: c.id, name: c.name, values, digits: 0 })
        }
      if (monitor && clock) {
        rgbPins.forEach((role, j) => {
          const id = monitor.id + '.' + role.toUpperCase()
          const label = labels.get(nets.get(monitor.id + '.' + role))
          const source = clock.channels.find((c) => c.wire === nets.get(monitor.id + '.pclk'))!
          add(id, label ? id + ' · ' + label : id, (_, t) =>
            j
              ? monitor.history[j][Math.floor(t / divide) & 255]
              : source.values[(t + clock.origin) % source.values.length],
          )
        })
      }
      if (probes) {
        const lines = probes.outputs.map(([wire, node]) => {
          const values = new Int32Array(length)
          const name = labels.has(wire) ? labels.get(wire) + ' · ' + node.name : node.name
          channels.push({ id: node.name, name, values, digits: 0 })
          return { node, values }
        })
        for (let j = 0; j < length;) {
          const t = end - length + j
          const pins = words[(reset + 1 + Math.floor(t / perTick)) % capacity]
          probes.sample(pins)
          const next = Math.min(length, j + perTick - (t % perTick))
          for (const { node, values } of lines) values.fill((node.bits >>> (pins & 31)) & 1, j, next)
          j = next
        }
      }
      add('A', 'A15…A0', (i) => words[i] & 65535, 4)
      add('D', 'D7…D0', (i) => bytes[i], 2)
      controls.forEach((role, n) => add(role, name('/' + role), (i) => 1 - ((words[i] >>> (24 + n)) & 1)))
      add('INT', name('/INT'), (i) => irq[i])
      for (let n = 0; n < 16; n++) add('A' + n, name('A' + n), (i) => (words[i] >>> n) & 1)
      for (let n = 0; n < 8; n++)
        add('D' + n, name('D' + n), (i) => (bytes[i] < 0 ? -1 : (bytes[i] >>> n) & 1))
      return {
        channels,
        video: clock?.video?.map((c) => c.id),
        step: 1 / (hz * perTick),
        end: cycles * perTick,
        cycles,
        divide,
      }
    },
  }
}
