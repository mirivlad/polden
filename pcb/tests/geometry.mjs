import { mouse } from './mouse.mjs'
import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    await page.goto(process.env.PCB_URL)
    const source = '../sim/tests/pcb/divider.ppcb'
    await page.setInputFiles('#file', source)
    await page.waitForSelector('[data-ref="R1"]')
    const { screen, shot, drag } = mouse(page, type)
    const click = async (x, y) => page.mouse.click(...(await screen(x, y)))
    const save = async () => {
      const got = page.waitForEvent('download')
      await page.click('#save')
      return JSON.parse(await readFile(await (await got).path()))
    }
    await drag([115, 80], [118, 82])
    await page.click('#draw-hole')
    await click(90, 72)
    await drag([90, 72], [96, 74])
    await page.click('#draw-port')
    await click(104, 45)
    await drag([104, 45], [100, 45])
    await drag([106, 50], [108, 51])
    await page.click('#draw-outline')
    for (const point of [
      [0, 0],
      [90, 0],
      [90, 12],
      [118, 12],
      [118, 82],
      [0, 82],
    ])
      await click(...point)
    await page.click('#finish')
    await drag([90, 12], [94, 12])
    const b = await save()
    assert.equal(b.format, 'polden.pcb/4')
    assert.equal(b.width, 118)
    assert.equal(b.outline[2].x, 94)
    assert.equal(b.mechanics.holes[1].x, 96)
    assert.deepEqual(b.mechanics.connectors[0], {
      name: 'XP1',
      x: 100,
      y: 45,
      width: 16,
      depth: 12,
      height: 10,
    })
    const size = await page.locator('[data-handle=size]').boundingBox()
    const canvas = await page.locator('#board').boundingBox()
    assert.ok(size.x + size.width <= canvas.x + canvas.width)
    assert.ok(size.y + size.height <= canvas.y + canvas.height)
    await shot('outline')
    await page.selectOption('#angle','free')
    await page.click('#copper summary')
    await page.selectOption('#tracks', '1')
    await drag([85, 40], [81, 40])
    await drag([81, 20], [78, 18])
    await page.fill('#track-width', '0.6')
    await page.selectOption('#track-layer', 'B.Cu')
    await page.click('#track-style')
    const edited = await save()
    assert.equal(edited.tracks[1].width, 0.6)
    assert.equal(edited.tracks[1].layer, 'B.Cu')
    assert.deepEqual(edited.tracks[1].bends, [
      { x: 78, y: 18 },
      { x: 81, y: 60 },
    ])
    await page.uncheck('#backside')
    assert.ok(!(await page.locator('[data-track="1"]').isVisible()))
    await page.check('#backside')
    await page.click('#retrace')
    await click(79, 20)
    await page.mouse.move(...(await screen(87, 42)))
    await shot('routing')
    await page.keyboard.press('Escape')
    assert.deepEqual((await save()).tracks, edited.tracks)
    await page.selectOption('#tracks', '0')
    const confirmConflict = page.waitForEvent('dialog').then(async (dialog) => {
      assert.equal(dialog.type(), 'confirm')
      assert.match(dialog.message(), /пересечение.*свободном режиме/)
      await dialog.accept()
    })
    await drag([20, 20], [20, 42])
    await confirmConflict
    await page.click('#check-copper')
    await page.waitForSelector('[data-violation]')
    assert.match(await page.textContent('#violations'), /пересечение/)
    await shot('violations')
    assert.deepEqual(errors, [])
    console.log(type.name(), 'geometry, segments, bends and violations OK')
  } finally {
    await browser.close()
  }
}
