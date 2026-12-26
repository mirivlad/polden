import { chromium, firefox } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const server = await type.launchServer()
  const b = await type.connect(server.wsEndpoint())
  const monitor = process.env.MEASURE_PSS
    ? spawn('python3', ['-u', 'tests/pss.py', String(server.process().pid)], {
        stdio: ['pipe', 'inherit', 'inherit'],
      })
    : null
  try {
    const p = await b.newPage()
    await p.goto(process.env.SIM_URL || 'http://127.0.0.1:18743')
    await p.waitForSelector('#values strong')
    for (let n = 0; n < (monitor ? 10 : 1); n++) {
      const result = await p.evaluate(async () => {
        const { example } = await import('/circuit.js')
        const { simulate } = await import('/run.js')
        const model = example()
        model.experiments[0].stop = 0.1
        model.probes.pop()
        for (let n = 2; n <= 4; n++) {
          const r = 'R' + n,
            c = 'C' + n
          model.components.push(
            { ...model.components[1], id: r, params: { value: 1000 * n } },
            { ...model.components[2], id: c },
          )
          const wire = (a, b) => model.wires.push({ id: 'W' + (model.wires.length + 1), a, b, bends: [] })
          wire('V1.p', r + '.a')
          wire(r + '.b', c + '.a')
          wire(c + '.b', 'G1.g')
          model.probes.push({ id: 'ABCD'[n - 1], quantity: 'V', reference: null, at: c + '.a' })
        }
        const { x, lines } = await simulate(model, 1, new AbortController().signal)
        let error = 0
        for (const [index, line] of lines.entries())
          for (let i = 0; i < x.length; i++) {
            const expected = 5 * (1 - Math.exp(-x[i] / (0.001 * (index + 1))))
            error = Math.max(error, Math.abs(expected - line.values[i]))
          }
        return { count: x.length, channels: lines.length, error, stop: x.at(-1) }
      })
      console.log(type.name(), result)
      assert(result.count > 100000 && result.channels === 4 && result.error < 0.001 && result.stop === 0.1)
      monitor?.stdin.write(n + 1 + '\n')
    }
  } finally {
    if (monitor) {
      const exit = once(monitor, 'exit')
      monitor.stdin.end()
      assert.equal((await exit)[0], 0)
    }
    await server.close()
  }
}
