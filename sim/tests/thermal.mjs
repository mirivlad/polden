import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const rv = process.argv[2] === 'pico2'
const pico = rv || process.argv[2] === 'pico'
const model = rv ? 'PICO2' : 'PICO'
const board = model + '1'
const example = pico ? model.toLowerCase() : 'thermostat'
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
    if (pico) {
      const blank = await browser.newPage({ viewport: { width: 1480, height: 940 } })
      blank.setDefaultTimeout(8000)
      await blank.goto(process.env.SIM_URL)
      await blank.click('#create')
      await blank.click('#toggle')
      const box = await blank.locator('#sheet').boundingBox()
      for (const [selector, x] of [
        ['model=' + model, 0],
        ['lab=V', -320],
      ]) {
        if (x) await blank.click('#lab summary')
        await blank.click('[data-' + selector + ']')
        await blank.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2)
      }
      for (const pin of ['V1.p', board + '.vsys', 'V1.n', board + '.gnd']) {
        if (pin.startsWith('V1')) await blank.click('#terminals')
        await blank.selectOption('#terminal', pin)
        await blank.click('#apply')
      }
      await blank.click('[data-id=' + board + ']')
      // RV32IM or Thumb: load UART0 address, write 'A' to DR, WFI.
      const buffer = Buffer.from(
        rv ? '37050740930510042320b500730050106f000000' : '002004200900001002484121016030bffde7000000400340',
        'hex',
      )
      await blank.setInputFiles('#firmware', {
        name: 'uart.bin',
        mimeType: 'application/octet-stream',
        buffer,
      })
      await blank.waitForFunction(() => document.querySelector('#properties select').value !== '')
      await blank.click('#power')
      await blank.waitForFunction(() => document.querySelector('#registers').textContent.includes('UART A'))
      await blank.close()
    }
    await page.goto(process.env.SIM_URL)
    await page.waitForSelector('#projects[open]')
    await page.click('[data-example="' + example + '.psim"]')
    await page.waitForSelector('[data-id=HEAT1]')
    if (pico) {
      const image = JSON.parse(await readFile('Examples/' + example + '.psim')).resources[0]
      const buffer = Buffer.from(image.data, 'base64')
      await page.click('[data-id=' + board + ']')
      await page.locator('#properties select').selectOption('')
      await page.setInputFiles('#firmware', { name: 'own.bin', mimeType: 'application/octet-stream', buffer })
      await page.waitForFunction(() => document.querySelector('#properties select').value !== '')
      await page.click('#power')
      await switching(true)
      const pc = rv ? 0x20000000 : buffer.readUInt32LE(4) - 1
      await page.fill('#breakpoint', String(pc))
      await page.click('#reset')
      await page.waitForFunction(
        (pc) =>
          document.querySelector('#registers').textContent.startsWith('PC 0x' + pc.toString(16) + ' · 0 '),
        pc,
      )
      await page.fill('#breakpoint', '')
      await page.click('#advance')
      await page.waitForFunction(() => !document.querySelector('#registers').textContent.includes(' · 0 т.'))
      await page.click('#play')
    } else {
      await flash('tests/avr/wrong-input.hex')
      await page.click('#power')
      await screen('SENSOR ERROR')
      await switching(false)
      assert.match(await page.textContent('#registers'), /ADC1 · 0 /)
      await page.click('#leave')
      await flash('tests/avr/regulator.hex')
      await page.click('#power')
    }
    await switching(true)
    await screen('TEMP: 2')
    await switching(false)
    await switching(true)
    await page.click('[data-id=SET]')
    await screen('SET:31')
    await switching(true)
    assert.match(await page.textContent('#registers'), /ADC0 · \d+ · 1\./)
    if (process.env.SIM_SCREEN)
      await page.screenshot({
        path: process.env.SIM_SCREEN + (pico ? '-' + example : '') + '-' + type.name() + '.png',
      })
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
