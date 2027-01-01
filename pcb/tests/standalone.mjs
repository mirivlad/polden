import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { mouse } from './mouse.mjs'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    page.setDefaultTimeout(12000)
    const { screen, drag, shot } = mouse(page, type)
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    await page.goto(process.env.PCB_URL)
    const menu = () => page.click('nav details:first-child summary')
    await menu()
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    await page.click('#new')
    await page.fill('#project-name', 'Контрольная плата')
    await page.fill('#project-width', '105')
    await page.fill('#project-height', '65')
    await page.click('#project-apply')
    await shot('blank')
    for (const name of ['R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16', 'LED_D5.0mm']) {
      await page.click('#add-part')
      await page.fill('#search', name)
      await page.click('#part-apply')
    }
    await page.click('#undo')
    assert.equal(await page.locator('[data-ref]').count(), 1)
    await page.click('#redo')
    await page.click('#new-net')
    await page.fill('#net-names', 'OUT')
    for (const pin of ['R1.pin2', 'LED1.pin1']) await page.check('#members [value="' + pin + '"]')
    await page.click('#net-apply')
    await page.click('#undo')
    assert.equal(await page.locator('#net option').count(), 4)
    await page.click('#redo')
    assert.equal(await page.locator('#net option').count(), 3)
    await drag([15, 15], [30, 25])
    await drag([40, 15], [65, 40])
    await page.selectOption('#angle','free')
    await page.click('#trace')
    await page.click('[data-pad="R1.2"]')
    await page.mouse.click(...(await screen(48, 25)))
    await page.mouse.click(...(await screen(48, 40)))
    await page.click('[data-pad="LED1.1"]')
    await page.click('#check-copper')
    assert.match(await page.textContent('#violations'), /нарушений 0 · осталось соединений 0/)
    await page.click('#undo')
    assert.equal(await page.locator('[data-track]').count(), 0)
    await page.click('#redo')
    assert.equal(await page.locator('[data-track]').count(), 1)
    const save = async () => {
      const event = page.waitForEvent('download')
      await page.keyboard.press('Control+s')
      return (await event).path()
    }
    const file = await save()
    const b = JSON.parse(await readFile(file))
    assert.equal(b.width, 105)
    assert.equal(b.height, 65)
    assert.deepEqual(
      b.parts.map((p) => [p.x, p.y]),
      [
        [30, 25],
        [65, 40],
      ],
    )
    assert.deepEqual(b.tracks[0].bends, [
      { x: 48, y: 25 },
      { x: 48, y: 40 },
    ])
    await page.reload()
    await page.setInputFiles('#file', file)
    await page.waitForSelector('[data-track]')
    assert.deepEqual(JSON.parse(await readFile(await save())), b)
    await shot('standalone')
    await page.click('#mechanics summary')
    await page.click('#add-hole')
    await page.click('#undo')
    assert.equal(await page.locator('[data-handle=hole]').count(), 0)
    await page.click('#redo')
    assert.equal(await page.locator('[data-handle=hole]').count(), 1)
    await page.getByText('Черновик сохранён', { exact: true }).waitFor()
    let warned = false
    page.once('dialog', async (d) => {
      warned = d.type() === 'beforeunload'
      await d.accept()
    })
    await page.reload()
    assert.ok(warned)
    await menu()
    await page.click('#restore')
    await page.locator('#drafts .pair:first-child button:first-child').click()
    await page.waitForSelector('[data-handle=hole]')
    const restored = JSON.parse(await readFile(await save()))
    assert.deepEqual(restored.tracks, b.tracks)
    assert.equal(restored.mechanics.holes.length, 1)
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'standalone creation, routing, undo, offline save, warning and draft recovery OK',
    )
  } finally {
    await browser.close()
  }
}
