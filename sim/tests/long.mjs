import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { text } from 'node:stream/consumers'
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
    await openRC(p)
    await p.waitForSelector('#values strong')
    const document = await p.evaluate(async () => {
      const { example } = await import('/circuit.js')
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
      return JSON.stringify(model)
    })
    await p.locator('#file').setInputFiles({
      name: 'four-rc.psim',
      mimeType: 'application/json',
      buffer: Buffer.from(document),
    })
    await p.waitForSelector('[data-id=R4]')
    for (let n = 0; n < (monitor ? 10 : 1); n++) {
      await p.click('#run')
      await p.waitForSelector('#values .D strong')
      const graph = p.getByRole('slider', { name: /График/ })
      await graph.press('Home')
      await graph.press('PageUp')
      assert.match(await graph.getAttribute('aria-valuetext'), /Канал A .*Канал D /)
      const pending = p.waitForEvent('download')
      await p.click('#csv')
      const download = await pending
      const rows = (await text(await download.createReadStream())).split('\r\n')
      await download.delete()
      assert.equal(rows.shift(), 'X (с),A (В),B (В),C (В),D (В)')
      let error = 0,
        stop = -1
      for (const row of rows) {
        const [time, ...channels] = row.split(',').map(Number)
        assert(time > stop)
        stop = time
        assert.equal(channels.length, 4)
        for (const [index, value] of channels.entries()) {
          const expected = 5 * (1 - Math.exp(-time / (0.001 * (index + 1))))
          error = Math.max(error, Math.abs(expected - value))
        }
      }
      console.log(type.name(), { count: rows.length, error, stop })
      assert(rows.length > 100000 && error < 0.001 && stop === 0.1)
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
