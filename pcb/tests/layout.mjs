import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { mouse } from './mouse.mjs'

for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage()
    const errors = []
    page.setDefaultTimeout(7500)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(process.env.PCB_URL)
    const source = '../sim/tests/pcb/divider.ppcb'
    await page.setInputFiles('#file', source)
    await page.waitForSelector('[data-track]')
    const { shot } = mouse(page, type)
    for (const [width, height] of [
      [1440, 900],
      [1280, 720],
      [1024, 768],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await page.click('#fit')
      const rects = await page.evaluate(() => {
        const visible = ['header', '#routebar', '#left', 'section', '#right', '#statusbar']
          .map((id) => document.querySelector(id))
          .filter((el) => el.clientHeight)
        const rectangles = visible.map((el) => el.getBoundingClientRect())
        const bad = []
        for (const [i, r] of rectangles.entries()) {
          if (r.left < -0.1 || r.right > innerWidth + 0.1 || r.top < -0.1 || r.bottom > innerHeight + 0.1)
            bad.push(visible[i].id + ' outside window')
          if (visible[i].matches('aside') && visible[i].scrollWidth > visible[i].clientWidth + 1)
            bad.push(visible[i].id + ' overflow')
          for (const q of rectangles.slice(i + 1))
            if (
              Math.min(r.right, q.right) > Math.max(r.left, q.left) + 1 &&
              Math.min(r.bottom, q.bottom) > Math.max(r.top, q.top) + 1
            )
              bad.push(visible[i].id + ' overlap')
        }
        const area = document.querySelector('#board').getBoundingClientRect()
        return { bad, w: area.width, h: area.height }
      })
      await shot('layout-' + width)
      assert.deepEqual(rects.bad, [])
      assert.ok(rects.w > width * 0.52 && rects.h > height * 0.51, JSON.stringify(rects))
      console.log(type.name(), width, height, 'canvas', rects.w, rects.h)
    }
    await page.setViewportSize({ width: 1366, height: 768 })
    const b = JSON.parse(await readFile(source))
    const { parts, nets } = b
    const [a, c] = parts[0].pins
    ;[a.net, c.net] = [c.net, a.net]
    const swap = { parts, nets, width: b.width, height: b.height, title: b.title, format: 'polden.pcb/1' }
    const compare = async () => {
      await page.setInputFiles('#compare-file', {
        name: 'changed.ppcb',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(swap)),
      })
      await page.waitForSelector('#compare-dialog')
      assert.match(await page.textContent('#differences'), /разные сети/)
    }
    await compare()
    await page.click('#compare-dialog [data-close]')
    assert.equal(await page.locator('[data-track]').count(), 3)
    await compare()
    await shot('conflict')
    await page.click('#accept-update')
    assert.equal(await page.locator('[data-track]').count(), 1)
    await page.click('#undo')
    assert.equal(await page.locator('[data-track]').count(), 3)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
