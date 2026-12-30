import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1480, height: 940 } })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => {
      console.error(e)
      errors.push(e.message)
    })
    await page.goto(process.env.SIM_URL)
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.click('[data-example="z80-chips.psim"]')
    await page.waitForSelector('[data-id=CPU1]')
    await page.click('#filemenu summary')
    await page.click('#pcb-transfer')
    const frame = page.frameLocator('#pcb iframe')
    await frame.locator('#net').selectOption({ label: 'A0 · стенд' })
    assert.match(await frame.locator('#status').textContent(), /4 поз.*45 сетей.*сети 3/)
    assert.equal(await frame.locator('#board path').count(), 2)
    const upload = frame.locator('#footprint')
    await upload.setInputFiles({
      name: 'wrong.kicad_mod',
      mimeType: 'text/plain',
      buffer: Buffer.from('(footprint "wrong" (pad "1" thru_hole rect (at 0 0)))'),
    })
    await frame.getByText('Площадки не совпадают').waitFor()
    for (const [ref, n, width] of [
      ['CPU1', 40, 15.24],
      ['DD1', 16, 7.62],
      ['ROM1', 28, 15.24],
      ['RAM1', 28, 15.24],
    ]) {
      await frame.locator('#ref').selectOption(ref)
      const name = 'DIP-' + n + '_W' + width + 'mm'
      const pads = Array.from(
        { length: n },
        (_, i) =>
          '(pad "' +
          (i + 1) +
          '" thru_hole circle (at ' +
          (i < n / 2 ? 0 : width) +
          ' ' +
          Math.min(i, n - i - 1) * 2.54 +
          '))',
      )
      await upload.setInputFiles(
        process.env.KICAD_DIP
          ? process.env.KICAD_DIP + '/' + name + '.kicad_mod'
          : {
              name: name + '.kicad_mod',
              mimeType: 'text/plain',
              buffer: Buffer.from('(footprint "' + name + '" ' + pads.join(' ') + ')'),
            },
      )
      await frame.locator('#package').filter({ hasText: 'Площадки сверены' }).waitFor()
    }
    assert.equal(await frame.locator('#report').textContent(), '')
    await frame.locator('#x').fill('96')
    await frame.locator('#x').press('Tab')
    if (process.env.SIM_SCREEN)
      await page.screenshot({ path: process.env.SIM_SCREEN + '-' + type.name() + '.png' })
    const got = page.waitForEvent('download')
    await frame.locator('#save').click()
    const buffer = await readFile(await (await got).path())
    const board = JSON.parse(buffer)
    assert.equal(board.parts[3].x, 96)
    assert.equal(board.parts.flatMap((x) => x.layout).length, 112)
    await page.click('#pcb form button')
    await page.context().setOffline(true)
    await page.goto(new URL('/pcb.html', process.env.SIM_URL).href)
    await page.setInputFiles('#file', { name: 'z80.ppcb', mimeType: 'application/json', buffer })
    await page.selectOption('#net', { label: 'A0 · стенд' })
    assert.equal(await page.locator('#board path').count(), 2)
    assert.equal(await page.locator('tbody .active td').first().textContent(), '30')
    assert.deepEqual(errors, [])
    console.log(type.name(), 'Z80 · 4 packages, 112 pads, 45 nets, A0, mismatch, offline transfer')
  } finally {
    await browser.close()
  }
}
