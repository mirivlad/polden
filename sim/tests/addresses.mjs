import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const { CAD_URL, SIM_URL, PLATFORM_URL, PCB_PUBLIC_URL, SCREEN_DIR } = process.env
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(PLATFORM_URL)
    for (const [id, url] of [
      ['sim', SIM_URL],
      ['cad', CAD_URL],
      ['pcb', PCB_PUBLIC_URL],
    ])
      assert.equal(await page.locator('#launch-' + id).evaluate((a) => a.href), new URL(url).href)
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (SCREEN_DIR)
        await page.screenshot({ path: SCREEN_DIR + '/home-' + type.name() + width + '.png', fullPage: true })
    }
    await page.goto(SIM_URL)
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.click('[data-example="z80-chips.psim"]')
    await page.waitForSelector('[data-id=CPU1]')
    async function transfer(url) {
      await page.click('#filemenu summary')
      await page.click('#pcb-transfer')
      const board = page.frameLocator('#pcb iframe')
      await board.locator('#net').selectOption({ label: 'A0 · стенд' })
      assert.equal(await board.locator('body').evaluate(() => location.href), new URL(url).href)
      assert.match(await board.locator('#status').textContent(), /4 поз.*45 сетей.*сети 3/)
      return board
    }
    const board = await transfer(PCB_PUBLIC_URL)
    const download = page.waitForEvent('download')
    await board.locator('#save').click()
    const buffer = await readFile(await (await download).path())
    await page.click('#pcb form button')
    await page.context().setOffline(true)
    await transfer(new URL('/pcb.html', SIM_URL))
    await page.goto(new URL('/platform/', SIM_URL).href)
    await page.waitForSelector('#launch-pcb')
    await page.context().setOffline(false)
    await page.goto(PCB_PUBLIC_URL)
    await page.setInputFiles('#file', { name: 'board.ppcb', mimeType: 'application/json', buffer })
    await page.selectOption('#net', { label: 'A0 · стенд' })
    assert.equal(await page.locator('#board path').count(), 2)
    assert.equal(await page.locator('#platform-home').evaluate((a) => a.href), new URL(PLATFORM_URL).href)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'configured origins, Z80 transfer, save, offline fallback, reopen')
  } finally {
    await browser.close()
  }
}
