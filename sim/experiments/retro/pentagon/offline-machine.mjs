import { chromium, firefox } from 'playwright'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const buffer = await readFile(process.argv[2])
const dir = process.argv[3]
await mkdir(dir, { recursive: true })
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 1810, height: 1120 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('dialog', (d) => d.accept())
    page.setDefaultTimeout(45000)
    const click = (id) => page.click('#' + id)
    const wait = (pattern) =>
      page.waitForFunction(
        (re) => new RegExp(re).test(document.querySelector('#z-memory').textContent),
        pattern,
      )
    const open = async (bytes) => {
      await page.setInputFiles('#file', { name: 'V3.psim', mimeType: 'application/json', buffer: bytes })
      await page.waitForSelector('[data-id=FLOPPY1]', { state: 'attached' })
    }
    const run = async () => {
      await click('power')
      await page.fill('#z-address', '8000')
      await page.getByText('Тестовая дискета', { exact: true }).click()
    }
    await page.goto(process.env.SIM_URL)
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page.reload()
    await open(buffer)
    const start = await page.locator('#sheet').getAttribute('viewBox')
    const rect = await page.locator('#sheet').boundingBox()
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.wheel(0, -100)
    await page.waitForFunction((s) => document.querySelector('#sheet').getAttribute('viewBox') !== s, start)
    await click('fit')
    const fits = () =>
      page.evaluate(() => {
        const sheet = document.querySelector('#sheet')
        const rect = sheet.getBoundingClientRect()
        return [...sheet.querySelectorAll('.component')].every((node) => {
          const b = node.getBoundingClientRect()
          return (
            b.width > 0 &&
            b.left >= rect.left &&
            b.right <= rect.right &&
            b.top >= rect.top &&
            b.bottom <= rect.bottom
          )
        })
      })
    assert.ok(await fits())
    const download = page.waitForEvent('download')
    await click('download')
    const saved = await readFile(await (await download).path())
    assert.equal(JSON.parse(saved).schemaVersion, 11)
    assert.ok(JSON.parse(saved).view.zoom < 0.25)
    assert.deepEqual(JSON.parse(saved).labels, JSON.parse(buffer).labels)
    await page.reload()
    await page.waitForSelector('#projects[open]')
    await open(saved)
    await run()
    await wait('8000  A5 .. FF 0F 40 00 00 A5')
    await wait('8008  00 C3')
    assert.ok(await fits())
    assert.ok(
      await page
        .locator('#rgb-panel canvas')
        .evaluate(
          (c) => c.getBoundingClientRect().bottom <= c.closest('aside').getBoundingClientRect().bottom,
        ),
    )
    await page.waitForFunction(() => document.querySelector('.rgb-status').textContent.includes('48,8281'))
    const color = (rgb) =>
      page.waitForFunction(
        (rgb) =>
          document
            .querySelector('#rgb-panel canvas')
            .getContext('2d')
            .getImageData(64, 58, 1, 1)
            .data.join() === rgb,
        rgb,
      )
    await color('0,0,255,255')
    const meters = await page.locator('.tone-meter output').allTextContents()
    assert.match(meters.join(' '), /875 Гц.*625 Гц/)
    await page.keyboard.down('z')
    await page.keyboard.down('ArrowRight')
    await page.keyboard.down('ControlRight')
    await wait('8008  11 C3')
    await wait('8000  A5 .. FD')
    await color('255,255,0,255')
    for (const k of ['ControlRight', 'ArrowRight', 'z']) await page.keyboard.up(k)
    await wait('8008  00 C3')
    await color('0,0,255,255')
    await click('leave')
    await page.reload()
    await page.waitForSelector('#projects[open]')
    await open(buffer)
    await run()
    await wait('8000  A5 .. FF 0F 40 00 00 A5')
    await color('0,0,255,255')
    await click('play')
    await page.screenshot({ path: dir + '/' + type.name() + '.png' })
    await click('leave')
    const fault = JSON.parse(saved)
    fault.labels.find((l) => l.at === 'DD28.a18').text = 'GND'
    await page.reload()
    await page.waitForSelector('#projects[open]')
    await open(Buffer.from(JSON.stringify(fault)))
    await run()
    await wait('8000  EE 00 00 0F 00 1F 00 A5')
    await page.screenshot({ path: dir + '/' + type.name() + '-fault.png' })
    assert.deepEqual(errors, [])
    const report = {
      browser: type.name(),
      version: browser.version(),
      meters,
      fault: await page.textContent('#z-memory'),
      errors,
    }
    await writeFile(dir + '/' + type.name() + '.json', JSON.stringify(report, null, 2))
    console.log(
      type.name(),
      'offline V3 reopen, ROM, TRD, RGBI, PSG, Z, Kempston, extension and S512 fault OK',
    )
  } finally {
    await browser.close()
  }
}
