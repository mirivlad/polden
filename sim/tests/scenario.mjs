import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  const page = await b.newPage({ viewport: { width: 1366, height: 800 }, acceptDownloads: true })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err)
  })
  const click = (s) => page.locator(s).click()
  const prompts = []
  page.on('dialog', (d) => {
    if (d.message().includes('Версии движка')) {
      prompts.push(d.message())
      if (prompts.length === 1) return d.dismiss()
    }
    return d.accept()
  })
  const save = async () => {
    const pending = page.waitForEvent('download')
    await click('#download')
    return fs.readFile(await (await pending).path())
  }
  try {
    await page.goto(process.env.SIM_URL || 'http://127.0.0.1:18743')
    await openRC(page)
    await page.waitForFunction(() => document.querySelector('#values strong'))
    if (type === chromium) await page.screenshot({ path: '/tmp/sim-screen.png' })
    await click('#filemenu summary')
    await click('#new')
    for (const [part, x, y] of [
      ['V', -150, 0],
      ['R', 0, -100],
      ['R', 150, 0],
      ['G', 0, 100],
    ]) {
      await click('[data-model=' + part + ']')
      const rect = await page.locator('#sheet').boundingBox()
      await page.mouse.click(rect.x + rect.width / 2 + x, rect.y + rect.height / 2 + y)
      if (x) await click('#rotate')
    }
    for (const key of ['V1.p', 'R1.a', 'R1.b', 'R2.a', 'V1.n', 'G1.g', 'G1.g', 'R2.b', '#A', 'R2.a', '#run'])
      await click(key.startsWith('#') ? key : '[data-pin="' + key + '"]')
    const measured = () =>
      page.waitForFunction(() => document.querySelector('#values strong')?.textContent === '2,5 В')
    await measured()
    const bytes = await save()
    const file = page.locator('#file')
    await file.setInputFiles({
      name: 'future.psim',
      mimeType: 'application/json',
      buffer: Buffer.from('{"schemaVersion":999}'),
    })
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Версия'))
    await measured()
    await click('#filemenu summary')
    await click('#new')
    await file.setInputFiles({ name: 'original.psim', mimeType: 'application/json', buffer: bytes })
    await page.waitForSelector('[data-id=V1]')
    await click('#run')
    await measured()
    const previous = JSON.parse(bytes)
    previous.models.sha256 = 'f'.repeat(64)
    const previousBytes = Buffer.from(JSON.stringify(previous))
    await file.setInputFiles({ name: 'previous.psim', mimeType: 'application/json', buffer: previousBytes })
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Проект открыт')
    await click('#run')
    assert.equal(prompts.length, 1)
    assert.deepEqual(await save(), previousBytes)
    await click('#run')
    await measured()
    assert.equal(prompts.length, 2)
    assert.deepEqual(await save(), bytes)
    await click('#undo')
    assert.deepEqual(await save(), previousBytes)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'PASS new → divider → 2.5 V → unknown version → reopen → 2.5 V')
  } finally {
    await b.close()
  }
}
