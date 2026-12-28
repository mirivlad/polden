import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const files = []
const examples = ['rc', 'divider', 'logic', 'mixed']
const url = process.env.SIM_URL
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    if (!files.length) {
      const source = await b.newPage()
      await source.goto(url)
      await openRC(source)
      await source.waitForSelector('#values strong')
      for (const id of examples) {
        await source.click('#choose')
        await source.click('#' + id)
        await source.click('#run')
        await source.waitForSelector('#values strong')
        const values = await source.locator('#values').textContent()
        const download = source.waitForEvent('download')
        await source.click('#download')
        const bytes = await readFile(await (await download).path())
        files.push({ id, bytes, values })
      }
      await source.close()
    }
    const context = await b.newContext()
    const page = await context.newPage()
    const outside = []
    page.on('request', (req) => {
      if (new URL(req.url()).origin !== url) outside.push(req.url())
    })
    await page.goto(url)
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page.reload()
    await openRC(page)
    await page.waitForSelector('#values strong')
    for (const { id, bytes, values } of files) {
      await page
        .locator('#file')
        .setInputFiles({ name: id + '.psim', mimeType: 'application/json', buffer: bytes })
      await page.waitForFunction(() => document.querySelector('#status').textContent === 'Проект открыт')
      await page.click('#run')
      await page.waitForSelector('#values strong')
      assert.equal(await page.locator('#values').textContent(), values)
      const download = page.waitForEvent('download')
      await page.click('#download')
      assert.deepEqual(await readFile(await (await download).path()), bytes)
    }
    assert.deepEqual(outside, [])
    console.log(type.name(), '4 files in fresh offline profile: identical readings and project bytes')
  } finally {
    await b.close()
  }
}
