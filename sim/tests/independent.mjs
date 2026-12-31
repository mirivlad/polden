import { chromium, firefox } from 'playwright'
import { openRC } from './start.mjs'
import assert from 'node:assert/strict'

// One container per run. A page may only load resources from its own server.
const { APP_URL, APP } = process.env
for (const type of [chromium, firefox]) {
  const browser = await type.launch(
    type === firefox ? { headless: !process.env.DISPLAY } : { args: ['--enable-unsafe-swiftshader'] },
  )
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.protocol.startsWith('http') && url.origin !== APP_URL) {
        errors.push(url.origin)
        return route.abort()
      }
      return route.continue()
    })
    await page.goto(APP_URL)
    if (APP === 'platform') {
      await page.click('#devices')
      await page.fill('#name', 'Отдельный проект')
      await page.click('#create button')
      await page.locator('#save').waitFor()
    } else if (APP === 'sim') await openRC(page)
    else if (APP === 'pcb') {
      await page.click('#new')
      await page.click('#project-apply')
      await page.click('#add-part')
      await page.click('#part-apply')
      await page.waitForSelector('[data-ref]')
    } else {
      assert.equal(APP, 'cad')
      await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 240000 })
      await page.waitForFunction(() => document.body.dataset.status === 'Готово')
    }
    assert.deepEqual(errors, [])
    console.log(type.name(), APP, 'separate container OK')
  } finally {
    await browser.close()
  }
}
