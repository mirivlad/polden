import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'

// Use the real configuration served by the candidate images, never a mocked route.
const { CAD_URL, SIM_URL } = process.env
assert.notEqual(new URL(CAD_URL).hostname, new URL(SIM_URL).hostname)
for (const type of [chromium, firefox]) {
  const b = await type.launch(
    type === chromium
      ? { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }
      : { headless: !process.env.DISPLAY },
  )
  try {
    const context = await b.newContext()
    const page = await context.newPage()
    async function follow(from, id, url) {
      const [next] = await Promise.all([context.waitForEvent('page'), from.locator(id).click()])
      await next.waitForURL(new URL(url).href)
      assert(await next.evaluate(() => !window.opener && !document.referrer))
      return next
    }
    await page.goto(CAD_URL)
    assert(await page.locator('#launcher').isHidden())
    await page.click('#suite-apps summary')
    assert.equal(await page.locator('#suite-apps [data-suite-tool=pcb]').evaluate((a) => a.href), new URL(process.env.PCB_PUBLIC_URL).href)
    const sim = await follow(page, '#suite-apps [data-suite-tool=sim]', SIM_URL)
    await openRC(sim)
    const url = new URL(process.env.PLATFORM_URL || '/platform/', SIM_URL)
    const home = await follow(sim, '#platform-home', url)
    const board = await follow(home, '#launch-pcb', new URL(process.env.PCB_PUBLIC_URL || '/pcb.html', SIM_URL))
    await board.waitForSelector('#open')
    assert.equal(await board.locator('#platform-home').evaluate((a) => a.href), url.href)
    await board.close()
    await home.close()
    await page.waitForSelector('body[data-ready]', { timeout: 240000 })
    assert.equal(await page.getAttribute('body', 'data-ready'), 'true', await page.innerText('#errors'))
    assert(await page.locator('#demo').isEnabled())
    const start = await follow(page, '#platform-home', url)
    assert.equal(await start.locator('#launch-cad').evaluate((a) => a.href), new URL(CAD_URL).href)
    assert(await page.locator('#launcher').isHidden())
    assert(await sim.locator('#values strong').first().isVisible())
    console.log(type.name(), 'platform → SIM and CAD → platform, editors preserved')
  } finally {
    await b.close()
  }
}
