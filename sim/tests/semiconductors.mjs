import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'

for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage()
    await page.goto(process.env.SIM_URL)
    const data = await page.evaluate(async () => {
      const { blank, open, serialize } = await import('/project.js')
      const { stockParts, offsets, binding } = await import('/parts.js')
      const { simulate } = await import('/run.js')
      const p = blank()
      const part = stockParts.find((p) => p.behavior.kind === 'scr')
      function add(id, model, params = {}) {
        const c = { id, model, params, x: 0, y: 0, turn: 0 }
        p.components.push(c)
        return c
      }
      function wire(a, b) {
        p.wires.push({ id: 'W' + p.wires.length, a, b, bends: [] })
      }
      Object.assign(add('VS1', 'SCR'), { part, offsets: offsets(part) })
      add('G1', 'G')
      add('V1', 'Vpulse', { offset: 0, value: 5, frequency: 1000, duty: 70, edge: 1e-5 })
      const gate = add('V2', 'Vpulse', { offset: 0, value: 5, frequency: 500, duty: 5, edge: 2e-5 })
      add('R1', 'R', { value: 100 })
      add('R2', 'R', { value: 1000 })
      wire('V1.p', 'R1.a')
      wire('R1.b', 'VS1.a')
      wire('V2.p', 'R2.a')
      wire('R2.b', 'VS1.g')
      for (const k of ['V1.n', 'V2.n', 'VS1.k']) wire(k, 'G1.g')
      p.probes.push({ id: 'A', quantity: 'V', at: 'R1.a', reference: 'R1.b' })
      p.experiments[0] = { mode: 'tran', step: 1e-6, stop: 0.0016, start: 0, source: null }
      async function sample() {
        const copy = await open(new TextEncoder().encode(serialize(p)))
        const data = await simulate(copy, 1, new AbortController().signal)
        return [50, 500, 900, 1400].map(
          (t) => data.lines[0].values[data.x.findIndex((x) => x >= t * 1e-6)] * 10,
        )
      }
      const triggered = await sample()
      gate.params.value = 0.1
      const weak = await sample()
      async function device(kind) {
        p.wires = []
        p.probes = []
        p.components = []
        add('G1', 'G')
        const d = stockParts.find((part) => part.behavior.kind === kind)
        Object.assign(add('U1', binding[kind]), { part: d, offsets: offsets(d) })
        if (kind === 'diode') {
          add('I1', 'I', { value: 0.01 })
          wire('I1.n', 'U1.a')
          wire('I1.p', 'G1.g')
          wire('U1.k', 'G1.g')
          p.probes.push({ id: 'A', quantity: 'V', at: 'U1.a', reference: null })
          p.experiments[0] = { mode: 'dc', step: 0.001, start: 0.001, stop: 0.01, source: 'I1' }
        } else {
          add('V1', 'V', { value: 5 })
          add('I1', 'I', { value: 1e-5 })
          wire('V1.p', 'U1.c')
          wire('I1.n', 'U1.b')
          for (const pin of ['V1.n', 'I1.p', 'U1.e']) wire(pin, 'G1.g')
          p.probes.push(
            { id: 'A', quantity: 'V', at: 'U1.b', reference: null },
            { id: 'B', quantity: 'A', at: 'V1.p', reference: null },
          )
          p.experiments[0].mode = 'op'
        }
        const measure = async () => {
          const copy = await open(new TextEncoder().encode(serialize(p)))
          const result = await simulate(copy, 1, new AbortController().signal)
          return { lines: result.lines.map((l) => Array.from(l.values)), steps: Array.from(result.x) }
        }
        const {
          lines: [volts, current],
          steps,
        } = await measure()
        if (kind === 'npn') return [volts[0], -current[0]]
        p.components.pop()
        add('V1', 'V', { value: 20 })
        p.wires = []
        wire('U1.a', 'V1.n')
        wire('U1.k', 'V1.p')
        wire('V1.n', 'G1.g')
        p.probes = [{ id: 'A', at: 'V1.p', quantity: 'A', reference: null }]
        p.experiments[0] = { mode: 'op', start: 0, stop: 1, step: 1, source: null }
        return [volts, (await measure()).lines[0][0], steps]
      }
      return { triggered, weak, diode: await device('diode'), npn: await device('npn') }
    })
    console.log(type.name(), 'SCR (mA), 1N4148 (V,A), BC547 (V,A)', data)
    const [forward, reverse, steps] = data.diode
    assert.equal(steps.length, 10)
    for (let ma = 1; ma <= 10; ma++) {
      const i = steps.findIndex((a) => Math.abs(a - ma / 1000) < 1e-10)
      assert(i >= 0)
      const predicted = 1.9 * 0.025865 * Math.log1p(steps[i] / 4e-9)
      assert(Math.abs(forward[i] - predicted) < 0.002)
    }
    assert(forward.at(-1) < 1 && Math.abs(reverse) < 25e-9)
    const [vbe, ic] = data.npn
    assert(vbe > 0.58 && vbe < 0.7 && Math.abs(ic - 0.002) < 1e-5)
    const [on, held, zero, off] = data.triggered
    assert(on > 30 && on < 50 && held > 30 && held < 50)
    assert(Math.abs(zero) < 0.001 && Math.abs(off) < 0.001)
    assert(data.weak.every((i) => Math.abs(i) < 0.001))
  } finally {
    await browser.close()
  }
}
