import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { sample } from './ibis-fixture.mjs'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 940 } })
    p.setDefaultTimeout(12000)
    await p.goto(process.env.SIM_URL)
    await p.click('[data-example="xor.psim"]')
    await p.click('#part-open')
    await p.fill('#part-query', 'К155ЛА3')
    await p.locator('#part-list button').first().click()
    await p.click('#sup-open')
    const load = async (text) => {
      await p.setInputFiles('#sup-data', {
        name: 'test.ibs',
        mimeType: 'text/plain',
        buffer: Buffer.from(text),
      })
      await p.click('#sup-form button')
    }
    await p.fill('#sup-source', 'Контрольный образец')
    await p.fill('#sup-license', 'CC0')
    await load(sample.replace('1 1A A', '1 1A Y'))
    await p.waitForFunction(() => document.querySelector('#sup-error').textContent.includes('№1'))
    assert(await p.isHidden('#sup-save'))
    await load(sample)
    await p.click('#sup-preview summary')
    assert.match(await p.textContent('#sup-preview'), /14 · VCC → power/)
    await p.check('#sup-preview input')
    await p.click('#sup-save')
    await p.waitForSelector('#sup-dialog', { state: 'hidden' })
    assert.equal(await p.locator('#part-list button').count(), 1)
    const pending = p.waitForEvent('download')
    await p.click('#part-export')
    const part = JSON.parse(await readFile(await (await pending).path()))
    assert.equal(part.ratings.highInV, 3)
    assert.equal(part.ratings.riseNs, 22)
    assert.match(part.ratings.conditions, /1.5 нс/)
    console.log(type.name(), part.marking, part.ratings.conditions)
  } finally {
    await b.close()
  }
}
