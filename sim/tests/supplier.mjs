import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 940 } })
    p.setDefaultTimeout(12000)
    await p.goto(process.env.SIM_URL)
    await p.click('[data-example="kt315.psim"]')
    await p.click('#part-open')
    await p.fill('#part-query', 'КТ315Г')
    await p.locator('#part-list button').first().click()
    await p.click('#sup-open')
    const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
    const csv = 'marking;КТ315Г\npin.1;E\npin.2;C\npin.3;B\nconditions;Контрольный образец\npowerMw;100'
    await p.setInputFiles('#sup-data', file('test.csv', csv.replace('1;E', '1;C')))
    await p.setInputFiles('#sup-model', file('q.lib', '.model own NPN(Is=1e-14 Bf=50 Vaf=80)'))
    await p.fill('#sup-source', 'Контрольная модель')
    await p.fill('#sup-license', 'CC0')
    await p.click('#sup-form button')
    await p.waitForFunction(() => document.querySelector('#sup-error').textContent.includes('pin.1'))
    assert(await p.isHidden('#sup-save'))
    await p.setInputFiles('#sup-data', file('test.csv', csv))
    await p.click('#sup-form button')
    await p.click('#sup-save')
    assert.match(await p.textContent('#sup-error'), /неподдерживаемые/)
    assert.equal(await p.getByLabel('Вывод c', { exact: true }).inputValue(), '2')
    await p.check('#sup-preview input')
    assert.equal(await p.textContent('#sup-error'), '')
    if (process.env.SUP_SCREEN) await p.screenshot({ path: process.env.SUP_SCREEN + type.name() + '.png' })
    await p.click('#sup-save')
    await p.waitForSelector('#sup-dialog', { state: 'hidden' })
    assert.equal(await p.locator('#part-list button').count(), 1)
    const pending = p.waitForEvent('download')
    await p.click('#part-export')
    const part = JSON.parse(await readFile(await (await pending).path()))
    assert.equal(part.behavior.parameters.Bf, 50)
    assert.equal(part.ratings.powerMw, 100)
    assert.match(part.ratings.conditions, /vaf/)
    assert.match(part.source, /Контрольная модель/)
    assert.match(part.license, /CC0/)
    const voltage = await p.evaluate(async (part) => {
      const { open, serialize } = await import('/project.js')
      const { simulate } = await import('/run.js')
      const p = await open(new Uint8Array(await (await fetch('/Examples/kt315.psim')).arrayBuffer()))
      p.components.find((c) => c.id === 'Q1').part = part
      const copy = await open(new TextEncoder().encode(serialize(p)))
      const data = await simulate(copy, 1, new AbortController().signal)
      return data.lines[1].values[0]
    }, part)
    assert(Math.abs(voltage - 7.976) < 0.01)
    console.log(type.name(), part.marking, voltage)
  } finally {
    await b.close()
  }
}
