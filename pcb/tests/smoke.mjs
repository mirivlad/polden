import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const path = '../sim/tests/pcb/divider.ppcb'
    for (const route of ['/', '/pcb.html']) {
      await page.goto(new URL(route, process.env.PCB_URL).href)
      await page.setInputFiles('#file', path)
      await page.waitForSelector('[data-ref="V1"]')
      const download = page.waitForEvent('download')
      await page.click('#save')
      assert.deepEqual(
        JSON.parse(await readFile(await (await download).path())),
        JSON.parse(await readFile(path)),
      )
    }
    const { parts, nets, width, height, title, mechanics } = JSON.parse(await readFile(path))
    for (const version of [1, 2]) {
      const legacy = {
        parts,
        nets,
        width,
        height,
        title,
        format: 'polden.pcb/' + version,
        ...(version === 2 ? { mechanics } : {}),
      }
      await page.setInputFiles('#file', {
        name: 'old.ppcb',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(legacy)),
      })
      await page.waitForFunction(() => !document.querySelector('[data-track]'))
      const download = page.waitForEvent('download')
      await page.click('#save')
      assert.deepEqual(JSON.parse(await readFile(await (await download).path())), legacy)
    }
    assert.deepEqual(errors, [])
    console.log(type.name(), 'OK')
  } finally {
    await browser.close()
  }
}
