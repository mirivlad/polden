import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
    await page.goto(process.env.SIM_URL)
    await page.waitForSelector('#projects[open]')
    await page.setInputFiles('#file', process.env.NET_FILE)
    await page.waitForSelector('[data-id=DD13]')
    const result = await page.evaluate(async () => {
      const svg = document.querySelector('#sheet'),
        cpu = svg.querySelector('[data-id=DD13]')
      const rect = svg.getBoundingClientRect(),
        initial = svg.getAttribute('viewBox')
      const frame = () => new Promise(requestAnimationFrame)
      await frame()
      const t0 = performance.now(),
        times = []
      for (let i = 0; i < 16; i++) {
        const t = performance.now()
        svg.dispatchEvent(
          new WheelEvent('wheel', {
            clientX: rect.left + 300,
            clientY: rect.top + 280,
            deltaY: i % 2 ? 100 : -100,
            cancelable: true,
          }),
        )
        times.push(performance.now() - t)
        await frame()
        if (!i && svg.getAttribute('viewBox') === initial) throw Error('Zoom did not change')
      }
      const elapsed = performance.now() - t0
      return {
        nodes: svg.querySelectorAll('*').length,
        handlerMs: times.reduce((a, b) => a + b) / times.length,
        frameMs: elapsed / 16,
        retained: cpu.isConnected,
      }
    })
    console.log(type.name(), result)
    if (!process.env.BASELINE) {
      assert(result.retained)
      const sheet = page.locator('#sheet')
      const cpu = await sheet.locator('[data-id=DD13]').elementHandle()
      const box = await sheet.boundingBox()
      const view = await sheet.getAttribute('viewBox')
      await page.mouse.move(box.x + 500, box.y + 300)
      await page.mouse.down({ button: 'middle' })
      await page.mouse.move(box.x + 200, box.y + 180, { steps: 5 })
      await page.mouse.up({ button: 'middle' })
      assert.notEqual(await sheet.getAttribute('viewBox'), view)
      assert(await cpu.evaluate((node) => node.isConnected))
      assert.equal(await sheet.locator('.net-label').count(), 2456)
      await page.click('#fit')
      assert(await cpu.evaluate((node) => node.isConnected))
    }
  } finally {
    await browser.close()
  }
}
