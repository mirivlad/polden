import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const p = await b.newPage()
    const externalModels = []
    p.on('request', (req) => {
      if (new URL(req.url()).pathname.endsWith('.cm')) externalModels.push(req.url())
    })
    await p.goto(process.env.SIM_URL || 'http://127.0.0.1:18743')
    await openRC(p)
    await p.waitForSelector('#values strong')
    for (const mode of ['mixed', 'fine', 'logic', 'threshold', 'load', 'AND', 'OR', 'XOR', 'NOT']) {
      const res = await p.evaluate(async (mode) => {
        const { mixedExample } = await import('/circuit.js')
        const model = mixedExample(['mixed', 'fine', 'threshold', 'load'].includes(mode))
        if (mode === 'fine') model.experiments[0].step /= 2
        if (mode === 'threshold') model.components.find((c) => c.id === 'ADC1').params.high = 4.5
        if (mode === 'load') model.components.find((c) => c.id === 'R2').params.value = 100
        if (['AND', 'OR', 'XOR', 'NOT'].includes(mode)) {
          model.components[2].model = mode
          if (mode === 'NOT') {
            model.wires.shift()
            model.wires[0].b = 'XOR1.a'
            model.wires[1].a = 'XOR1.b'
            model.components.shift()
          } else {
            model.components[0].model = 'CLK'
            model.components[0].params = { frequency: 500, start: 0.00025 }
            model.components[1].params.start = 0.0005
          }
        }
        const { simulate } = await import('/run.js')
        const r = await simulate(model, 1, new AbortController().signal)
        if (r.error) throw Error(r.error)
        return {
          events: r.events.map((e) => e.points.map((p) => [p.step, p.value])),
          values: r.lines.map((l) => l.values.at(-1)),
          sample: [0.0001, 0.0004, 0.0008, 0.0018].map(
            (t) => r.lines[0].values[r.x.findIndex((v) => v >= t)],
          ),
        }
      }, mode)
      console.log(type.name(), mode, res.sample)
      const expected = {
        AND: [0, 0, 1, 0],
        OR: [0, 1, 1, 1],
        XOR: [0, 1, 0, 1],
        NOT: [1, 1, 1, 0],
        logic: [1, 1, 1, 0],
      }
      if (expected[mode]) assert.deepEqual(res.sample, expected[mode])
      if (mode === 'mixed' || mode === 'fine') {
        assert.deepEqual(
          res.events[0].map((point) => point[1]),
          ['0s', 'Us', '1s'],
        )
        assert(Math.abs(res.events[0][2][0] + 0.001 * Math.log(0.4)) < (mode === 'mixed' ? 1e-6 : 5e-7))
        assert(Math.abs(res.events[2][1][0] - res.events[1][1][0] - 2e-6) < 1e-12)
      }
      if (mode === 'threshold')
        assert.deepEqual(
          res.events[2].map((point) => point[1]),
          ['0s', 'Us', '1s'],
        )
      if (['mixed', 'fine', 'load', 'threshold'].includes(mode))
        assert(Math.abs(res.values[1] - (mode === 'load' ? 2.5 : 4.5)) < 1e-6)
    }
    assert.deepEqual(externalModels, [])
  } finally {
    await b.close()
  }
}
