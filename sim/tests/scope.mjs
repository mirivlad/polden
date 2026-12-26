import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const p = await b.newPage({ viewport: { width: 1366, height: 800 } })
    p.setDefaultTimeout(7500)
    const errors = []
    p.on('pageerror', (err) => errors.push(err.message))
    p.on('dialog', (d) => d.accept())
    await p.goto(process.env.SIM_URL || 'http://127.0.0.1:18743')
    await p.waitForSelector('#values strong')
    await p.selectOption('#reading', 'rms')
    assert.match(await p.locator('#values .A strong').innerText(), /^4,19/)
    await p.selectOption('#reading', 'point')
    await p.click('canvas', { position: { x: 265, y: 50 } })
    await p.click('canvas', { position: { x: 475, y: 50 } })
    await p.click('#zoom')
    await p.click('#table')
    assert.equal(await p.locator('tbody tr').count(), 200)
    await p.click('#samples button')
    await p.click('#examples summary')
    await p.click('#divider')
    await p.click('[data-id=V1]')
    await p.click('#properties button')
    await p.click('#run')
    await p.waitForSelector('#values strong')
    assert.equal(await p.locator('#values .B strong').innerText(), '-2,5 мА')
    await p.click('#examples summary')
    await p.click('#mixed')
    await p.click('#run')
    await p.waitForSelector('#values strong')
    assert.equal(await p.locator('#values .B strong').innerText(), '4,5 В')
    if (type === chromium) await p.screenshot({ path: '/tmp/sim-mixed.png' })
    await p.click('#trigger')
    for (const id of ['csv', 'events']) {
      const wait = p.waitForEvent('download')
      await p.click('#' + id)
      assert(await (await wait).path())
    }
    await p.click('#examples summary')
    await p.click('#logic')
    const save = p.waitForEvent('download')
    await p.click('#download')
    const doc = JSON.parse(await readFile(await (await save).path(), 'utf8'))
    doc.experiments[0].stop = 0.006
    await p
      .locator('#file')
      .setInputFiles({
        name: 'clock.psim',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(doc)),
      })
    await p.waitForFunction(() => !document.querySelector('#values strong'))
    await p.click('#run')
    await p.waitForSelector('#values strong')
    await p.click('#trigger')
    assert.match(await p.locator('#delta').innerText(), /1 кГц/)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'RMS, cursors, table, current, DAC and exports OK')
  } finally {
    await b.close()
  }
}
