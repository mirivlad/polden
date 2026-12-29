import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 960 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', (d) => d.accept())
    const click = (id) => page.click('#' + id)
    const wait = (status) =>
      page.waitForFunction(
        (status) => document.querySelector('#z-memory').textContent.includes('8000  ' + status),
        status,
        { timeout: 10000 },
      )
    const drive = page.locator('.drive')
    const button = (text) => drive.getByRole('button', { name: text }).click()
    const save = async () => {
      const download = page.waitForEvent('download')
      await button('Скачать копию')
      return readFile(await (await download).path())
    }
    await page.goto(process.env.SIM_URL)
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page.reload()
    await page.click('[data-example="z80-disk.psim"]')
    await page.waitForSelector('[data-id=FLOPPY1]')
    await click('fit')
    await click('power')
    await page.fill('#z-address', '8000')
    await wait('00 80 FF')
    await button('Тестовая дискета')
    await wait('A5 00 40')
    const original = await save()
    assert.equal(original.length, 655360)
    assert.ok(original.subarray(256).every((b) => b === 0))
    await drive.getByRole('checkbox').click()
    await wait('A5 00 00')
    assert.match(await page.textContent('.disk-activity'), /Чт 1 · Зп 1/)
    const copy = await save()
    const expected = Buffer.from(original)
    expected.copy(expected, 256, 0, 256)
    assert.deepEqual(copy, expected)
    await button('Извлечь')
    await wait('00 80 FF')
    await drive
      .locator('input[type=file]')
      .setInputFiles({ buffer: copy, name: 'copy.trd', mimeType: 'application/octet-stream' })
    await wait('A5 00 40')
    await click('leave')
    await click('power')
    await wait('A5 00 40')
    assert.deepEqual(await save(), copy)
    await drive.locator('select').selectOption({ label: 'B' })
    await button('Тестовая дискета')
    await wait('A5 00 40')
    assert.deepEqual(await save(), original)
    await drive.locator('select').selectOption({ label: 'A' })
    assert.deepEqual(await save(), copy)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'offline TRD boot, protect, save, reopen and two drives OK')
  } finally {
    await browser.close()
  }
}
