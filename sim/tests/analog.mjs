import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const p = await b.newPage()
    await p.goto(process.env.SIM_URL || 'http://127.0.0.1:18743')
    for (const mode of ['op', 'dc', 'tran', 'ac']) {
      const res = await p.evaluate(async (mode) => {
        const { example } = await import('/circuit.js')
        const model = example(mode === 'tran' || mode === 'ac')
        model.experiments[0] = {
          mode,
          start: mode === 'ac' ? 1 : 0,
          stop: mode === 'ac' ? 10000 : mode === 'tran' ? 0.005 : 5,
          step: mode === 'ac' ? 100 : mode === 'tran' ? 1e-6 : 0.05,
          source: null,
        }
        const { simulate } = await import('/run.js')
        const r = await simulate(model, 1, new AbortController().signal)
        if (r.error) throw Error(r.error)
        const x = r.x,
          y = r.lines[0].values
        const i =
          mode === 'tran'
            ? x.findIndex((v) => v >= 0.001)
            : mode === 'ac'
              ? x.findIndex((v) => v >= 159)
              : x.length - 1
        return [x[i], y[i]]
      }, mode)
      console.log(type.name(), mode, res)
      const expected =
        mode === 'ac'
          ? 1 / Math.hypot(1, 2 * Math.PI * res[0] * 0.001)
          : mode === 'tran'
            ? 5 * (1 - Math.exp(-res[0] / 0.001))
            : 2.5
      assert(Math.abs(res[1] - expected) < 1e-4)
    }
  } finally {
    await b.close()
  }
}
