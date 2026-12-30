import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { openRC } from './start.mjs'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1480, height: 940 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', (d) => d.accept())
    page.setDefaultTimeout(9000)
    await page.goto(process.env.SIM_URL)
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await openRC(page)
    await page.click('#filemenu summary')
    await page.click('#new')
    for (const x of [-120, 120]) {
      await page.click('[data-model=R]')
      const box = await page.locator('#sheet').boundingBox()
      await page.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2)
    }
    for (const pin of ['R1.b', 'R2.a']) await page.click('[data-pin="' + pin + '"]')
    await page.click('#filemenu summary')
    await page.click('#pcb-transfer')
    const board = page.frameLocator('#pcb iframe')
    await board.locator('#catalog summary').click()
    for (const ref of ['R1', 'R2']) {
      await board.locator('#ref').selectOption(ref)
      await board.locator('#pattern').fill('0207')
      assert.equal(await board.locator('#patterns option').count(), 3)
      await board.locator('#patterns').selectOption('R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal')
      const mapping = board.locator('#pin-map select')
      await mapping.first().selectOption('2')
      await mapping.last().selectOption('2')
      await board.locator('#place').click()
      assert.match(await board.locator('#place-error').textContent(), /отдельная/)
      await mapping.last().selectOption('1')
      await board.locator('#place').click()
      await board.locator('#package').filter({ hasText: 'Площадки сверены' }).waitFor()
    }
    const download = page.waitForEvent('download')
    await board.locator('#save').click()
    const buffer = await readFile(await (await download).path())
    const { parts } = JSON.parse(buffer)
    assert.equal(parts[0].pins.find((p) => p.role === 'b').net, parts[1].pins.find((p) => p.role === 'a').net)
    assert.deepEqual(
      parts.map((p) => p.pins.map((i) => i.number)),
      [
        [2, 1],
        [2, 1],
      ],
    )
    await page.click('#pcb form button')
    await page.context().setOffline(true)
    await page.goto(new URL('/pcb.html', process.env.SIM_URL).href)
    await page.setInputFiles('#file', { name: 'blank.ppcb', mimeType: 'application/json', buffer })
    await page.click('#catalog summary')
    await page.waitForSelector('#preview circle')
    assert.equal(await page.locator('#pin-map select').first().inputValue(), '2')
    await page.goto(process.env.SIM_URL)
    await page.click('[data-example="z80-chips.psim"]')
    await page.waitForSelector('[data-id=CPU1]')
    await page.click('#filemenu summary')
    await page.click('#pcb-transfer')
    await board.locator('#catalog summary').click()
    for (const [ref, n, w] of [
      ['CPU1', 40, 15.24],
      ['DD1', 16, 7.62],
      ['ROM1', 28, 15.24],
      ['RAM1', 28, 15.24],
    ]) {
      await board.locator('#ref').selectOption(ref)
      await board.locator('#pattern').fill('DIP')
      await board.locator('#patterns').selectOption('DIP-' + n + '_W' + w + 'mm')
      assert.equal(await board.locator('#preview circle').count(), n)
      assert.equal(await board.locator('#pin-map select').count(), 0)
      await board.locator('#place').click()
    }
    await board.locator('#net').selectOption({ label: 'A0 · стенд' })
    assert.equal(await board.locator('#board path').count(), 2)
    assert.equal(await board.locator('#report').textContent(), '')
    if (process.env.SIM_SCREEN)
      await page.screenshot({ path: process.env.SIM_SCREEN + '-' + type.name() + '.png' })
    assert.deepEqual(errors, [])
    console.log(type.name(), 'manual mapping, linked R1/R2, offline reopen, 112 pads from catalog')
  } finally {
    await browser.close()
  }
}
