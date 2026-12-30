import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { symbols, footprint } from './kicad-fixture.mjs'
for (const browser of [chromium, firefox]) {
  const b = await browser.launch()
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 } })
    p.setDefaultTimeout(10000)
    await p.goto(process.env.SIM_URL)
    await p.click('#create')
    await p.click('#part-open')
    await p.click('#part-kicad')
    const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
    const root = process.env.KI_ROOT
    await p.setInputFiles(
      '#ki-library',
      root ? root + '/symbols/74xx.kicad_sym' : file('own.kicad_sym', symbols),
    )
    await p.selectOption('#ki-choice', root ? '7400' : 'Second')
    await p.fill('#ki-license', root ? 'Локальная проверка' : 'CC0')
    await p.setInputFiles('#ki-package', file('bad.kicad_mod', footprint.replace('"2"', '"3"')))
    await p.click('#ki-form button')
    await p.waitForFunction(() => document.querySelector('#ki-result').textContent.includes('площадка'))
    assert(await p.isHidden('#ki-save'))
    await p.setInputFiles(
      '#ki-package',
      root
        ? root + '/footprints/Package_DIP.pretty/DIP-14_W7.62mm.kicad_mod'
        : file('own.kicad_mod', footprint),
    )
    await p.click('#ki-form button')
    await p.waitForSelector('#ki-save')
    assert.equal(await p.locator('#ki-result img').count(), 0)
    assert.equal(await p.locator('.ki-section svg').count(), root ? 5 : 3)
    await p.fill('#ki-source', 'My library')
    assert(await p.isHidden('#ki-save'))
    await p.click('#ki-form button')
    if (process.env.KI_SCREEN) await p.screenshot({ path: process.env.KI_SCREEN + browser.name() + '.png' })
    await p.click('#ki-save')
    await p.waitForSelector('#ki-dialog', { state: 'hidden' })
    assert.equal(await p.locator('#part-list button').count(), 1)
    const pending = p.waitForEvent('download')
    await p.click('#part-export')
    const part = JSON.parse(await readFile(await (await pending).path()))
    assert.equal(part.marking, root ? '7400' : 'Second')
    assert.equal(part.source, 'My library')
    assert.equal(part.package.pins.length, root ? 14 : 3)
    assert.equal(part.sections.length, root ? 5 : 3)
    assert.equal(part.behavior.kind, 'reference')
    console.log(browser.name(), part.marking, part.package.model3d)
  } finally {
    await b.close()
  }
}
