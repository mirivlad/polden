import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const p = await b.newPage()
    const errors = []
    p.on('pageerror', (err) => errors.push(err.message))
    await p.goto(process.env.SIM_URL || 'http://127.0.0.1:18743')
    await openRC(p)
    await p.waitForSelector('#values strong')
    await p.evaluate(() => {
      window.live = 0
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          window.live++
        }
        terminate() {
          window.live--
          super.terminate()
        }
      }
    })
    const measurements = []
    for (let i = 0; i < 10; i++) {
      await p.evaluate(async (i) => {
        const click = (id) => document.getElementById(id).click()
        click('choose')
        await document.getElementById('rc').onclick()
        click('run')
        click('run')
        click('run')
        click('choose')
        await document.getElementById('divider').onclick()
        click('run')
      }, i)
      await p.waitForFunction(() => document.querySelector('#values strong')?.textContent === '2,5 В')
      assert.equal(await p.evaluate(() => window.live), 0)
      measurements.push(await p.locator('#values').textContent())
    }
    assert.equal(new Set(measurements).size, 1)
    assert.deepEqual(errors, [])
    console.log(type.name(), '30 starts, 10 stops, 10 switches, 0 live jobs')
  } finally {
    await b.close()
  }
}
