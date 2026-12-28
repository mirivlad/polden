import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const c = await b.newContext(),
      p = await c.newPage()
    const url = process.env.SIM_URL || 'http://127.0.0.1:18743'
    p.setDefaultTimeout(5000)
    await p.goto(url)
    await openRC(p)
    await p.click('[data-id=R1]')
    await p.fill('#properties input', '2,2 кОм')
    await p.press('#properties input', 'Enter')
    await p.keyboard.press('Control+z')
    assert.match(await p.inputValue('#properties input'), /^1 кОм/)
    await p.keyboard.press('Control+y')
    const part = p.locator('[data-id=R1]')
    const before = await part.boundingBox()
    await p.mouse.move(before.x + 30, before.y + 21)
    await p.mouse.down()
    await p.mouse.move(before.x + 70, before.y + 21)
    await p.mouse.up()
    assert.match(await part.getAttribute('transform'), /translate\(40 -100\)/)
    await p.keyboard.press('Control+d')
    await p.waitForSelector('[data-id=R2]')
    await p.keyboard.press('Delete')
    assert.equal(await p.locator('[data-id=R2]').count(), 0)
    await p.click('#wire')
    const w = await p.locator('#sheet').evaluate((s) => {
      const { x, y } = new DOMPoint(-100, -100).matrixTransform(s.getScreenCTM())
      return { x, y }
    })
    await p.mouse.click(w.x, w.y)
    await p.waitForSelector('[data-joint]')
    await p.keyboard.press('Escape')
    await p.close()
    const next = await c.newPage()
    next.setDefaultTimeout(5000)
    await next.goto(url)
    await next.click('#drafts')
    await next.getByRole('button', { name: 'Открыть', exact: true }).click()
    await next.waitForSelector('[data-joint]')
    await next.click('[data-id=R1]')
    assert.equal(await next.inputValue('#properties input'), '2,2 кОм')
    console.log(type.name(), 'edit, history, drag, split, crash recovery OK')
  } finally {
    await b.close()
  }
}
