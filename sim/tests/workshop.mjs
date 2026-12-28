import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } })
  page.setDefaultTimeout(12000)
  const click = (id) => page.click('#' + id)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Мой проект' : undefined))
  const menu = async (id) => {
    await click('filemenu summary')
    await click(id)
  }
  const copy = async () => {
    const wait = page.waitForEvent('download')
    await click('download')
    return readFile(await (await wait).path())
  }
  try {
    await page.goto(process.env.SIM_URL)
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    await click('divider')
    await page.waitForSelector('[data-id=R1]')
    const original = await copy()
    await page.click('[data-id=V1]')
    await click('owner')
    await page.waitForSelector('[data-id=V1].lab')
    await click('undo')
    assert.deepEqual(await copy(), original)
    await click('redo')
    await page.fill('#title', 'Мой проект')
    await page.press('#title', 'Tab')
    await menu('close')
    await click('stay')
    assert.equal(await page.inputValue('#title'), 'Мой проект')
    await menu('info')
    assert.match(await page.textContent('#about-project'), /Стенд 1/)
    await page.keyboard.press('Escape')
    await page.evaluate(() => {
      window.showSaveFilePicker = undefined
    })
    const wait = page.waitForEvent('download')
    await menu('save-as')
    const downloaded = await wait
    assert.equal(downloaded.suggestedFilename(), 'Мой проект.psim')
    const bytes = await readFile(await downloaded.path())
    await menu('close')
    await click('recent button:first-child')
    await page.waitForSelector('[data-id=V1].lab')
    assert.deepEqual(await copy(), bytes)
    await menu('open')
    await click('divider')
    await page.waitForSelector('#projects', { state: 'hidden' })
    assert.deepEqual(await copy(), original)
    await page.setInputFiles('#file', { name: 'copy.psim', mimeType: 'application/json', buffer: bytes })
    await page.waitForSelector('[data-id=V1].lab')
    assert.deepEqual(await copy(), bytes)
    await click('choose')
    await page.click('[data-example="avr-lcd.psim"]')
    await page.waitForSelector('[data-id=AVR1]')
    await click('power')
    await page.waitForFunction(() => document.querySelector('.lcd-line').textContent.includes('TEMP'))
    await click('leave')
    await click('choose')
    await page.click('[data-example="counter.psim"]')
    await page.waitForSelector('[data-id=FF1]')
    await click('power')
    await page.waitForSelector('#values strong')
    const press = page.locator('[data-id=BTN1]')
    await press.hover()
    await page.mouse.down()
    const count = async (value) =>
      page.waitForFunction(
        (value) =>
          [...document.querySelectorAll('#values strong')]
            .map((e) => e.textContent)
            .reverse()
            .join('') === value,
        value,
      )
    await count('01')
    await page.mouse.move(12, 12)
    await page.mouse.up()
    await page.waitForSelector('#journal li:nth-child(2)')
    await count('01')
    await press.focus()
    await page.keyboard.press('Space')
    await page.waitForSelector('#journal li:nth-child(4)')
    await count('10')
    await click('play')
    await page.waitForSelector('#advance:enabled')
    const elapsed = await page.textContent('#elapsed')
    await page.waitForTimeout(300)
    assert.equal(await page.textContent('#elapsed'), elapsed)
    await click('play')
    await page.waitForFunction((v) => document.querySelector('#elapsed').textContent !== v, elapsed)
    await count('10')
    await click('reset')
    await count('00')
    await click('leave')
    await click('choose')
    await click('rc')
    await page.waitForSelector('[data-id=C1]')
    const readings = await page.evaluate(async () => {
      const { example } = await import('./circuit.js')
      const { powerBlock } = await import('./power-block.js')
      const next = powerBlock(example())
      const signal = new AbortController().signal
      const result = []
      for (let i = 0; i < 4; i++) {
        const d = await next(signal)
        result.push([d.x.at(-1), d.lines[0].values.at(-1)])
      }
      return result
    })
    for (const [time, value] of readings) assert(Math.abs(5 * (1 - Math.exp(-time / 0.001)) - value) < 0.0001)
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'offline Examples, close, save as, recent, transfer, uninterrupted counter and RC',
      readings,
    )
  } catch (e) {
    console.error(errors, await page.textContent('#status'), await page.textContent('#journal'))
    throw e
  } finally {
    await browser.close()
  }
}
