import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const cold = [],
      cached = [],
      drag = []
    for (let run = 0; run < 10; run++) {
      const context = await b.newContext()
      const p = await context.newPage()
      await p.goto(process.env.SIM_URL)
      await openRC(p)
      const ready = async () => {
        await p.waitForSelector('#values strong')
        return Math.round(await p.evaluate(() => performance.now()))
      }
      cold.push(await ready())
      await p.click('#choose')
      await p.click('#offline')
      await p.waitForFunction(() => navigator.serviceWorker.controller)
      await context.setOffline(true)
      await p.reload()
      await openRC(p)
      cached.push(await ready())
      const doc = await p.evaluate(async () => {
        const { example } = await import('/circuit.js')
        const model = example()
        for (let n = 0; n < 96; n++) {
          model.components.push({
            ...model.components[1],
            id: 'R' + (n + 2),
            x: ((n % 12) - 6) * 100,
            y: 180 + Math.floor(n / 12) * 100,
          })
        }
        return JSON.stringify(model)
      })
      await p
        .locator('#file')
        .setInputFiles({ name: 'sheet.psim', mimeType: 'application/json', buffer: Buffer.from(doc) })
      await p.waitForSelector('[data-id=R97]', { state: 'attached' })
      await p.evaluate(() => {
        window.latency = []
        const sheet = document.querySelector('#sheet')
        sheet.addEventListener('pointermove', (ev) => {
          if (ev.buttons) requestAnimationFrame(() => window.latency.push(performance.now() - ev.timeStamp))
        })
      })
      const rect = await p.locator('[data-id=R1]').boundingBox()
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2
      await p.mouse.move(x, y)
      await p.mouse.down()
      await p.mouse.move(x + 100, y + 30, { steps: 20 })
      await p.mouse.up()
      drag.push(...(await p.evaluate(() => window.latency)))
      await context.close()
    }
    assert(drag.length >= 190)
    const p95 = (a) => a.sort((x, y) => x - y)[Math.ceil(0.95 * a.length) - 1]
    console.log(type.name(), { cold, cached, dragSamples: drag.length, p95: p95(drag) })
  } finally {
    await b.close()
  }
}
