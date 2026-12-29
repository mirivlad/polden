import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1540, height: 1040 } })
    page.setDefaultTimeout(13000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('dialog', (d) => d.accept())
    const click = (id) => page.click('#' + id)
    const expect = async (bytes) =>
      page.waitForFunction((t) => document.querySelector('#z-memory').textContent.includes(t), bytes)
    await page.goto(process.env.SIM_URL)
    await page.click('[data-example="z80-ports.psim"]')
    await page.waitForSelector('[data-id=PSG1]')
    await click('fit')
    await click('power')
    await expect('8008  00 0C')
    await page.waitForFunction(() =>
      document.querySelectorAll('.tone-meter output')[2]?.textContent.includes('400 Гц'),
    )
    assert.deepEqual(await page.locator('.tone-value').allTextContents(), [
      '1 кГц · 12/15',
      '500 Гц · 10/15',
      '400 Гц · 8/15',
    ])
    await page.keyboard.down('z')
    await page.keyboard.down('x')
    await page.keyboard.down('a')
    await expect('8000  F9 FE')
    await page.keyboard.up('x')
    await expect('8000  FD FE')
    const fire = page.locator('#sheet [data-contact="KEMP1.4"]')
    await fire.click({ modifiers: ['Shift'] })
    await page.keyboard.down('ArrowRight')
    await expect('8008  11 0C')
    await page.keyboard.up('ArrowRight')
    await fire.click({ modifiers: ['Shift'] })
    await page.keyboard.up('a')
    await page.keyboard.up('z')
    await expect('8000  FF FF')
    await expect('8008  00 0C')
    const key = page.locator('#inputs [data-contact="MATRIX1.2"]')
    await key.hover()
    await page.mouse.down()
    await expect('8000  FB')
    await page.mouse.up()
    await expect('8000  FF FF')
    const listen = page.locator('.tone-meter button').first()
    await listen.click()
    assert.equal(await listen.getAttribute('aria-pressed'), 'true')
    await click('reset')
    await expect('8008  00 0C')
    assert.equal(await listen.getAttribute('aria-pressed'), 'false')
    // Keep resume pending until close, even on hosts where audio starts instantly.
    await page.evaluate(() => {
      const audio = AudioContext.prototype
      Object.defineProperty(audio, 'state', { get: () => 'suspended', configurable: true })
      const close = audio.close
      let rejectResume
      audio.resume = () => new Promise((_, reject) => (rejectResume = reject))
      audio.close = function () {
        rejectResume(new Error('Closed before resume completed'))
        return close.call(this)
      }
    })
    await listen.click()
    await click('reset')
    await expect('8008  00 0C')
    assert.deepEqual(errors, [])
    await click('leave')
    const pending = page.waitForEvent('download')
    await click('download')
    const buffer = await readFile(await (await pending).path())
    await page.reload()
    await page.waitForSelector('#projects[open]')
    await page.setInputFiles('#file', { name: 'again.psim', mimeType: 'application/json', buffer })
    await page.waitForSelector('[data-id=PSG1]')
    await click('power')
    await expect('8008  00 0C')
    await page.keyboard.down('ArrowUp')
    await expect('8008  08 0C')
    await page.keyboard.up('ArrowUp')
    await expect('8008  00 0C')
    await click('leave')
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'matrix, simultaneous holds, schematic joystick, tone meters, reset and reopening OK',
    )
  } finally {
    await browser.close()
  }
}
