// Functional, settled TTL levels for the bench. Pin numbers follow the symbols in the supplied sheets.
// Compile only the paths to the requested probes. Unmodelled inputs must never silently become 0.
import { decode138 } from '../../../dist/pin-board.js'

const binary = {
  К555ЛА3: (a, b) => 1 ^ (a & b),
  К555ЛЕ1: (a, b) => 1 ^ (a | b),
  К555ЛИ1: (a, b) => a & b,
  К555ЛЛ1: (a, b) => a | b,
}
export function logic(board, ids, levels) {
  const drivers = new Map(),
    steps = [],
    active = new Set(),
    ready = new Set(Object.keys(levels))
  for (const id of ids) {
    const { value, pins } = board[id]
    if (pins.at(-1) !== 'VCC' || pins[pins.length / 2 - 1] !== 'GND') throw Error(id + ' · питание')
    const net = (n) => pins[n - 1]
    function gate(out, ins, fn) {
      const key = net(out)
      if (!key) return
      if (drivers.has(key) || ready.has(key)) throw Error(key + ' · два источника, ' + id + '.' + out)
      const [a, b, c, d, e, f] = ins.map(net)
      drivers.set(key, {
        pins: ins.map(net),
        run: () => {
          levels[key] = fn(levels[a], levels[b], levels[c], levels[d], levels[e], levels[f])
        },
      })
    }
    if (Object.hasOwn(binary, value)) {
      const groups =
        value === 'К555ЛЕ1'
          ? [
              [2, 3, 1],
              [5, 6, 4],
              [8, 9, 10],
              [11, 12, 13],
            ]
          : [
              [1, 2, 3],
              [4, 5, 6],
              [9, 10, 8],
              [12, 13, 11],
            ]
      for (const [a, b, y] of groups) gate(y, [a, b], binary[value])
    } else if (value === 'К555ЛН1') {
      for (const a of [1, 3, 5, 9, 11, 13]) gate(a < 7 ? a + 1 : a - 1, [a], (x) => 1 ^ x)
    } else if (value === 'К555КП11') {
      for (const [a, b, y] of [
        [2, 3, 4],
        [5, 6, 7],
        [11, 10, 9],
        [14, 13, 12],
      ])
        gate(y, [1, 15, a, b], (s, z, l, h) => (z ? null : s ? h : l))
    } else if (value === 'К555ИД7') {
      for (const [i, y] of [15, 14, 13, 12, 11, 10, 9, 7].entries())
        gate(y, [1, 2, 3, 6, 4, 5], (...v) => Number(decode138(...v) !== i))
    } else throw Error(id + ' · ' + value)
  }
  function probe(key) {
    if (ready.has(key)) return
    const driver = drivers.get(key)
    if (!driver || active.has(key)) throw Error(key + ' · обрыв или цикл, ' + [...active].join(' ← '))
    active.add(key)
    driver.pins.forEach(probe)
    active.delete(key)
    ready.add(key)
    steps.push(driver.run)
  }
  return function compile(outputs) {
    outputs.forEach(probe)
    return () => {
      for (const step of steps) step()
    }
  }
}

export function register(chip, v) {
  const p = [null, ...chip.pins]
  if (p.at(-1) !== 'VCC' || p[chip.pins.length / 2] !== 'GND') throw Error(chip.value + ' · питание')
  const bits = []
  function flip(clear, clock, d, q, nq, preset) {
    let previous = 0
    function write(x) {
      v[p[q]] = x
      if (nq) v[p[nq]] = 1 ^ x
    }
    write(0)
    bits.push(() => {
      const ck = v[p[clock]]
      if (preset && v[p[preset]] !== 1) throw Error(p[preset] + ' · ожидается высокий /PRE')
      if (!v[p[clear]]) write(0)
      else if (ck && !previous) write(v[p[d]])
      previous = ck
    })
  }
  if (chip.value === 'К555ТМ2') {
    flip(1, 3, 2, 5, 6, 4)
    flip(13, 11, 12, 9, 8, 10)
  } else if (chip.value === 'К555ТМ9') {
    for (const [d, q] of [
      [3, 2],
      [4, 5],
      [6, 7],
      [11, 10],
      [13, 12],
      [14, 15],
    ])
      flip(1, 9, d, q)
  } else throw Error(chip.value)
  return () => {
    for (const bit of bits) bit()
  }
}

export function drive(v, names, x) {
  for (let i = 0; i < names.length; i++) v[names[i]] = (x >>> i) & 1
}
export function sample(v, names) {
  let x = 0
  for (let i = 0; i < names.length; i++) {
    const bit = v[names[i]]
    if (bit !== 0 && bit !== 1) throw Error(names[i] + ' · нет уровня')
    x |= bit << i
  }
  return x
}
