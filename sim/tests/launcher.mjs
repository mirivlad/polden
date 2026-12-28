import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'

// Use disposable local builds. Configuration and the simulated offline cache are per test.
const { CAD_URL, SIM_URL } = process.env
assert.notEqual(new URL(CAD_URL).hostname, new URL(SIM_URL).hostname)
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const context = await b.newContext()
    const p = await context.newPage()
    const config = p.waitForResponse((r) => r.url().endsWith('/tools.json?launcher'))
    await p.goto(CAD_URL)
    assert.deepEqual(await (await config).json(), {})
    const link = p.locator('#launch-sim')
    assert(await link.isHidden())
    await p.route('**/tools.json?launcher', (route) => route.fulfill({ json: { sim: SIM_URL } }))
    await p.reload()
    await link.waitFor()
    await p.evaluate(async () => {
      await caches.open('polden-web-test')
    })
    const child = context.waitForEvent('page')
    await link.click()
    const sim = await child
    await openRC(sim)
    assert.equal(sim.url(), new URL(SIM_URL).href)
    assert(await sim.evaluate(() => !window.opener && !document.referrer))
    await sim.click((await sim.locator('#choose').count()) ? '#choose' : '#filemenu summary')
    await sim.click('#offline')
    await sim.waitForFunction(() => navigator.serviceWorker.controller)
    const names = await sim.evaluate(() => caches.keys())
    assert(names.length && names.every((k) => k.startsWith('polden-sim-')))
    assert.deepEqual(await p.evaluate(() => caches.keys()), ['polden-web-test'])
    assert(await p.locator('#launch-cad').isVisible())
    console.log(type.name(), 'launcher visibility, separate tab and caches OK')
  } finally {
    await b.close()
  }
}
