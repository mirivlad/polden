import { chromium, firefox } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  let page
  const errors = []
  const profile = async () => {
    page = await browser.newPage({ viewport: { width: 1480, height: 940 } })
    page.setDefaultTimeout(7500)
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'SET' : undefined))
    await page.goto(process.env.SIM_URL)
  }
  const click = (id) => page.click('#' + id)
  const screen = async (text) =>
    page.waitForFunction(
      (text) => [...document.querySelectorAll('.lcd-line')].some((l) => l.textContent.trim() === text),
      text,
    )
  const flash = async (name) => {
    await page.click('[data-id=AVR1]')
    await page.setInputFiles('#firmware', 'tests/avr/' + name + '.hex')
    await page.waitForFunction(
      (name) =>
        document.querySelector('#properties select').selectedOptions[0].textContent.includes(name + '.bin'),
      name,
    )
    await click('power')
  }
  const button = () => page.locator('[data-id=BTN1]')
  try {
    await profile()
    await click('create')
    await page.fill('#title', 'Терморегулятор')
    await page.press('#title', 'Tab')
    await click('toggle')
    const box = await page.locator('#sheet').boundingBox()
    for (const [model, x, y] of [
      ['AVR', -120, 0],
      ['LCD', 240, 0],
      ['LED', -360, 160],
      ['V', -120, -240],
      ['R', -360, 60],
      ['G', -320, 240],
      ['G', -80, -200],
      ['G', -280, -80],
      ['G', 40, -60],
      ['PWR', -160, -280],
      ['PWR', -280, -100],
      ['PWR', 40, -80],
    ]) {
      if (model === 'V') await click('lab summary')
      await page.click('[data-' + (model === 'V' ? 'lab' : 'model') + '=' + model + ']')
      await page.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2 + y)
    }
    const wire = async (a, b, count = 1) => {
      await click('terminals')
      for (const pin of [a, b]) {
        await page.selectOption('#terminal', pin)
        if (count > 1 && pin === b) await page.fill('#parallel', String(count))
        await click('apply')
      }
    }
    for (const [a, b] of [
      ['PWR2.p', 'AVR1.vcc'],
      ['G3.g', 'AVR1.gnd'],
      ['PWR3.p', 'LCD1.vcc'],
      ['G4.g', 'LCD1.gnd'],
      ['LCD1.gnd', 'LCD1.rw'],
      ['AVR1.pd6', 'R1.b'],
      ['R1.a', 'LED1.a'],
      ['LED1.k', 'G1.g'],
      ['V1.n', 'G2.g'],
      ['V1.p', 'PWR1.p'],
    ])
      await wire(a, b)
    await wire('AVR1.pb0', 'LCD1.d4', 6)
    await flash('FIRST')
    await screen('Hello 1602')
    await click('leave')
    await page.click('[data-model=BTN]')
    await page.mouse.click(box.x + box.width / 2 - 360, box.y + box.height / 2 - 20)
    await wire('BTN1.d', 'AVR1.pd2')
    await click('terminals')
    await page.selectOption('#terminal', 'BTN1.d')
    await click('name-net')
    await page.waitForSelector('.net-label')
    assert.equal(await page.textContent('.net-label'), 'SET')
    const signals = async () =>
      page
        .locator('.wire')
        .evaluateAll((lines) => lines.slice(-7, -1).map((line) => line.getAttribute('points')))
    const horizontal = await signals()
    assert.equal(new Set(horizontal).size, 6)

    assert(horizontal.every((line) => line.split(' ').length === 2))
    const point = async (x, y) =>
      page.locator('#sheet').evaluate(
        (s, [x, y]) => {
          const pt = new DOMPoint(x, y).matrixTransform(s.getScreenCTM())
          return [pt.x, pt.y]
        },
        [x, y],
      )
    const drag = async (x, y, dx, dy) => {
      await page.mouse.move(...(await point(x, y)))
      await page.mouse.down()
      await page.mouse.move(...(await point(x + dx, y + dy)), { steps: 4 })
      await page.mouse.up()
    }
    // Pull the outer signal into a dogleg, adjust a corner and restore the original bus.
    await drag(20, 80, 0, 40)
    assert.notDeepEqual(await signals(), horizontal)
    await page.waitForSelector('.bend')
    const afterDrag = await signals()
    await drag(-20, 120, 20, 20)
    assert.notDeepEqual(await signals(), afterDrag)
    await click('undo')
    await click('undo')
    assert.deepEqual(await signals(), horizontal)
    await page.mouse.dblclick(...(await point(20, 80)))
    await page.waitForSelector('.bend')
    await page.locator('.bend').first().click({ button: 'right' })
    assert.deepEqual(await signals(), horizontal)
    // Keep a manually displaced supply segment through movement, rotation and file transfer.
    await drag(-320, 200, 40, 0)
    await page.waitForSelector('.bend')
    const manual = await page.locator('.wire.selected').getAttribute('points')
    await drag(-360, -20, 20, 0)
    await click('rotate')
    await click('rotate')
    await click('rotate')
    await click('rotate')
    assert.equal(await page.locator('.wire').nth(7).getAttribute('points'), manual)
    await page.locator('[data-id=BTN1]').click()
    await page.locator('#sheet').evaluate((svg) => {
      for (const line of svg.querySelectorAll('.wire')) {
        const pts = [...line.points]
        if (pts.some((pt, i) => i > 0 && pt.x !== pts[i - 1].x && pt.y !== pts[i - 1].y))
          throw Error('Diagonal')
      }
    })
    await flash('FIRST')
    await screen('Hello 1602')
    await click('leave')
    await flash('BAD_INIT')
    await page.waitForFunction(
      () => Number(document.querySelector('#registers').textContent.match(/· (\d+)/)?.[1]) > 1200000,
    )
    assert.equal((await page.locator('.lcd-line').allTextContents()).join('').trim(), '')
    await click('leave')
    await flash('SECOND')
    await screen('TEMP: 24.5 C')
    await screen('HEATER: OFF')
    await button().hover()
    await page.mouse.down()
    await screen('HEATER: ON')
    await page.waitForSelector('[data-id=LED1].high')
    if (process.env.SIM_SCREEN)
      await page.screenshot({ path: process.env.SIM_SCREEN + '-' + type.name() + '.png' })
    await page.mouse.move(15, 15)
    await page.mouse.up()
    await screen('HEATER: OFF')
    await page.waitForSelector('[data-id=LED1]:not(.high)')
    await button().focus()
    await page.keyboard.down('Space')
    await screen('HEATER: ON')
    await page.keyboard.up('Space')
    await screen('HEATER: OFF')
    await click('play')
    await page.waitForSelector('#advance:enabled')
    const frozen = await page.textContent('#elapsed')
    await page.waitForTimeout(100)
    assert.equal(frozen, await page.textContent('#elapsed'))
    const regs = await page.textContent('#registers')
    assert.match(regs, /UART T/)
    await click('advance')
    await page.waitForFunction((v) => document.querySelector('#registers').textContent !== v, regs)
    await page.fill('#breakpoint', '0')
    await click('reset')
    await page.waitForFunction(() =>
      document.querySelector('#registers').textContent.startsWith('PC 0x0 · 0 '),
    )
    await page.fill('#breakpoint', '')
    await click('play')
    await screen('HEATER: OFF')
    await click('leave')
    const got = page.waitForEvent('download')
    await click('download')
    const bytes = await readFile(await (await got).path())
    const doc = JSON.parse(bytes)
    if (process.env.SIM_SCREEN) await writeFile(process.env.SIM_SCREEN + '-' + type.name() + '.psim', bytes)
    assert.equal(doc.components.filter((c) => c.lab).length, 1)
    assert.equal(doc.components.filter((c) => c.firmware).length, 1)
    await page.close()
    await profile()
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    const load = async (data) => {
      await page.setInputFiles('#file', { name: 'user.psim', mimeType: 'application/json', buffer: data })
      await page.waitForFunction(() => document.querySelector('#status').textContent === 'Проект открыт')
      await click('power')
    }
    await load(bytes)
    assert.equal(await page.locator('.wire').nth(7).getAttribute('points'), manual)
    await screen('TEMP: 24.5 C')
    await screen('HEATER: OFF')
    await button().hover()
    await page.mouse.down()
    await screen('HEATER: ON')
    await page.waitForSelector('[data-id=LED1].high')
    await page.mouse.up()
    await screen('HEATER: OFF')
    await page.waitForSelector('[data-id=LED1]:not(.high)')
    await click('leave')
    const disconnected = (pin) =>
      Buffer.from(JSON.stringify({ ...doc, wires: doc.wires.filter((w) => w.b !== pin) }))
    await load(disconnected('LCD1.e'))
    await page.waitForFunction(
      () => Number(document.querySelector('#registers').textContent.match(/· (\d+)/)?.[1]) > 1200000,
    )
    assert.equal((await page.locator('.lcd-line').allTextContents()).join('').trim(), '')
    await click('leave')
    await load(disconnected('LCD1.vcc'))
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('VCC'))
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'blank sheet, user HEX, LCD, LED, mouse, keyboard, step, power cycle, offline and wiring OK',
    )
  } catch (e) {
    if (process.env.SIM_SCREEN) await page.screenshot({ path: process.env.SIM_SCREEN + '-error.png' })
    console.error(
      await page.textContent('#status'),
      await page.textContent('#registers'),
      await page.locator('.lcd-line').allTextContents(),
      errors,
    )
    throw e
  } finally {
    await browser.close()
  }
}
