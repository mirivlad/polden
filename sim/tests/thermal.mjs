import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  const page = await browser.newPage({ viewport: { width: 1480, height: 940 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const screen = (value) =>
    page.waitForFunction(
      (s) => [...document.querySelectorAll('.lcd-line')].some((line) => line.textContent.includes(s)),
      value,
    )
  const switching = (on) =>
    page.waitForFunction(
      (on) =>
        document.querySelector('[data-id=HEAT1]').classList.contains('heating') === on &&
        document.querySelector('[data-id=LED1]').classList.contains('high') === on &&
        document
          .querySelectorAll('.lcd-line')[1]
          .textContent.trim()
          .endsWith(on ? 'ON' : 'OFF'),
      on,
    )
  const flash = async (path) => {
    await page.click('[data-id=AVR1]')
    await page.setInputFiles('#firmware', path)
    await page.waitForFunction(
      (name) => document.querySelector('#properties select').selectedOptions[0].textContent.includes(name),
      path.split('/').pop().replace('.hex', '.bin'),
    )
  }
  try {
    await page.goto(process.env.SIM_URL)
    await page.waitForSelector('#projects[open]')
    await page.click('[data-example="thermostat.psim"]')
    await page.waitForSelector('[data-id=HEAT1]')
    await flash('tests/avr/wrong-input.hex')
    await page.click('#power')
    await screen('SENSOR ERROR')
    await switching(false)
    assert.match(await page.textContent('#registers'), /ADC1 · 0 /)
    await page.click('#leave')
    await flash('tests/avr/regulator.hex')
    await page.click('#power')
    await switching(true)
    await screen('TEMP: 2')
    await switching(false)
    await switching(true)
    await page.click('[data-id=SET]')
    await screen('SET:31')
    await switching(true)
    assert.match(await page.textContent('#registers'), /ADC0 · \d+ · 1\./)
    if (process.env.SIM_SCREEN)
      await page.screenshot({ path: process.env.SIM_SCREEN + '-' + type.name() + '.png' })
    const enable = page.getByRole('button', { name: /^ENABLE/ })
    await enable.click()
    await switching(false)
    const ambient = page.getByLabel('Температура среды')
    await ambient.fill('5')
    await ambient.press('Tab')
    await page.waitForFunction(() => parseFloat(document.querySelector('.temperature').textContent) < 24)
    await enable.click()
    await switching(true)
    await page.click('.heat-controls button')
    await screen('SENSOR ERROR')
    await switching(false)
    assert.match(await page.textContent('.heat-controls p'), /TEMP +0.000/)
    await page.click('.heat-controls button')
    await switching(true)
    await page.click('#leave')
    const got = page.waitForEvent('download')
    await page.click('#download')
    const bytes = await readFile(await (await got).path())
    const copy = await browser.newPage()
    copy.setDefaultTimeout(8000)
    await copy.goto(process.env.SIM_URL)
    await copy.click('#offline')
    await copy.waitForFunction(() => navigator.serviceWorker.controller)
    await copy.context().setOffline(true)
    await copy.reload()
    await copy.setInputFiles('#file', { name: 'transfer.psim', mimeType: 'application/json', buffer: bytes })
    await copy.waitForSelector('[data-id=HEAT1]')
    await copy.click('#power')
    await copy.waitForSelector('[data-id=HEAT1].heating')
    await copy.waitForFunction(() =>
      document.querySelectorAll('.lcd-line')[1].textContent.includes('SET:30 HEAT:OFF'),
    )
    assert.deepEqual(errors, [])
    console.log(type.name(), 'setpoint, enable, ambient, sensor fault, recovery and transfer OK')
  } catch (e) {
    console.error(e, await page.locator('.lcd-line').allTextContents(), errors)
    throw e
  } finally {
    await browser.close()
  }
}
