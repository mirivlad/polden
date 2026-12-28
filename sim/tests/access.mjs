import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const p = await b.newPage({ viewport: { width: 1024, height: 720 } })
    p.setDefaultTimeout(7500)
    const errors = []
    p.on('pageerror', (err) => errors.push(err.message))
    p.on('dialog', (d) => d.accept())
    await p.goto(process.env.SIM_URL || 'http://127.0.0.1:18743')
    await openRC(p)
    await p.waitForSelector('#values strong')
    const enter = (s) => p.press(s, 'Enter')
    assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth))
    const wideFont = await p.addStyleTag({ content: ':root {font-family: DejaVu Sans, sans-serif}' })
    assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth))
    await wideFont.evaluate((element) => element.remove())
    await enter('#values .A')
    assert.equal(await p.locator('.wire.selected').count(), 1)
    await enter('#toggle')
    assert(await p.locator('#instruments').isHidden())
    await enter('#toggle')
    await p.dblclick('[data-id=R1]')
    await p.fill('#inline', '3 кОм')
    await enter('#inline')
    assert.equal(await p.inputValue('#properties input'), '3 кОм')
    await enter('#filemenu summary')
    await enter('#new')
    for (const [part, steps] of [
      ['V', -8],
      ['R', 0],
      ['R', 8],
      ['G', 0],
    ]) {
      await enter('[data-model=' + part + ']')
      for (let i = 0; i < Math.abs(steps); i++) await p.keyboard.press(steps < 0 ? 'ArrowLeft' : 'ArrowRight')
      if (steps) await p.keyboard.press('r')
      else for (let i = 0; i < 5; i++) await p.keyboard.press(part === 'G' ? 'ArrowDown' : 'ArrowUp')
    }
    const apply = async (pin) => {
      await p.selectOption('#terminal', pin)
      await enter('#apply')
    }
    for (const [a, b] of [
      ['V1.p', 'R1.a'],
      ['R1.b', 'R2.a'],
      ['R2.b', 'G1.g'],
      ['V1.n', 'G1.g'],
    ]) {
      await enter('#terminals')
      await apply(a)
      await apply(b)
    }
    await enter('#A')
    await enter('#terminals')
    await apply('R2.a')
    await p.keyboard.press('F5')
    await p.waitForSelector('#values strong')
    assert.equal(await p.locator('#values strong').textContent(), '2,5 В')
    await p.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('Full', 'QuotaExceededError')
      }
    })
    await p.fill('#title', 'Резервная копия')
    await p.press('#title', 'Tab')
    assert.match(await p.locator('#status').textContent(), /Скачайте проект/)
    const save = p.waitForEvent('download')
    await p.keyboard.press('Control+s')
    const doc = JSON.parse(await readFile(await (await save).path(), 'utf8'))
    assert.equal(doc.title, 'Резервная копия')
    assert.equal(doc.wires.length, 4)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'keyboard divider, highlight, inline edit and quota recovery OK')
  } finally {
    await b.close()
  }
}
