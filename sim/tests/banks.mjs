import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const projectDir = process.env.PENTAGON_PROJECTS
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    for (const size of [128, 1024]) {
      const context = await browser.newContext({ viewport: { width: 1810, height: 1120 } })
      const page = await context.newPage()
      page.setDefaultTimeout(25000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('dialog', (d) => d.accept())
      const click = (id) => page.click('#' + id)
      const until = async (re) =>
        page.waitForFunction((re) => new RegExp(re).test(document.querySelector('#z-memory').textContent), re)
      await page.goto(process.env.SIM_URL)
      await click('offline')
      await page.waitForFunction(() => navigator.serviceWorker.controller)
      await context.setOffline(true)
      await page.reload()
      if (projectDir) await page.setInputFiles('#file', projectDir + '/board' + size + '.psim')
      else await page.click('[data-example="z80-banks-' + size + '.psim"]')
      await page.waitForSelector('[data-id=SCAN1]')
      await click('fit')
      if (!projectDir) {
        await page.click('.component[data-id=RAM1]')
        await page.getByText('Паспорт и выводы…', { exact: true }).click()
        await click('part-compare')
        await page.fill('#part-query', 'AS6C4008-55TIN')
        assert.equal(await page.isDisabled('#part-replace'), true)
        assert.match(await page.textContent('#part-note'), /Различаются выводы/)
        await page.fill('#part-query', 'AS6C4008-55SIN')
        assert.match(await page.textContent('#part-note'), /Корпуса различаются/)
        await click('part-replace')
      }
      const wait = page.waitForEvent('download')
      await click('download')
      const buffer = await readFile(await (await wait).path())
      const saved = JSON.parse(buffer)
      if (!projectDir)
        assert.equal(saved.components.find((c) => c.id === 'RAM1').part.marking, 'AS6C4008-55SIN')
      await page.reload()
      await page.waitForSelector('#projects[open]')
      await page.setInputFiles('#file', { name: 'matrix.psim', mimeType: 'application/json', buffer })
      await page.waitForSelector('[data-id=SCAN1]')
      await click('power')
      await page.fill('#z-address', '8000')
      const prefix = '8000  A5 .. '
      await until(prefix + 'FF 5A ' + (size === 128 ? '08' : '40') + ' 00')
      await page.waitForFunction(() => document.querySelector('.rgb-status').textContent.includes('48,8281'))
      const key = (i) => page.click('#inputs [data-contact="MATRIX1.' + i + '"]', { modifiers: ['Shift'] })
      const color = (rgb) =>
        page.waitForFunction((rgb) => {
          const c = document.querySelector('#rgb-panel canvas')
          return c.getContext('2d').getImageData(64, 58, 1, 1).data.join() === rgb
        }, rgb)
      await color('0,0,255,255')
      await key(1)
      await until(prefix + 'FD')
      await color('255,255,0,255')
      await key(1)
      await color('0,0,255,255')
      await key(2)
      await until(prefix + 'FB 5A ' + (size === 128 ? '08 40' : '40 41'))
      await key(2)
      await until(prefix + 'FF')
      await color(size === 128 ? '255,255,0,255' : '0,0,255,255')
      await click('reset')
      await until(prefix + 'FF 5A .. 00')
      await color('0,0,255,255')
      assert.deepEqual(errors, [])
      console.log(type.name(), projectDir ? 'V3' : 'lab', size, 'banks, frame, lock, reset, offline OK')
      await context.close()
    }
  } finally {
    await browser.close()
  }
}
