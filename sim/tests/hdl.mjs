import { readFile } from 'node:fs/promises'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const page = await b.newPage()
    page.setDefaultTimeout(10000)
    page.on('dialog', (d) => d.accept())
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(process.env.SIM_URL)
    for (const replay of [false, true]) {
      const samples = await page.evaluate(async (replay) => {
        const { simulate } = await import('/run.js')
        const { open } = await import('/project.js')
        const model = await open(await (await fetch('/Examples/hdl.psim')).arrayBuffer())
        const result = await simulate(
          model,
          1,
          new AbortController().signal,
          replay
            ? async (_, tick, time) => {
                const a = model.recording.actions.find((a) => a.tick === tick)
                return a && { ...a, time }
              }
            : undefined,
        )
        if (result.error) throw Error(result.error)
        return Array.from({ length: 24 }, (_, i) => {
          const t = result.x.findIndex((x) => x >= 0.0002 + i * 0.00025)
          return result.lines.slice(3).reduce((n, line, j) => n + line.values[t] * (1 << j), 0)
        })
      }, replay)
      console.log(type.name(), samples)
      assert.deepEqual(
        samples,
        replay
          ? [0, 0, 1, 1, ...Array.from({ length: 16 }, (_, i) => (i + 2) & 15), 0, 1, 2, 3]
          : Array.from({ length: 24 }, (_, i) => (i + 1) & 15),
      )
    }
    await page.click('[data-example="hdl.psim"]')
    await page.click('[data-id=HDL1]')
    const source = page.locator('#hdl-source')
    const original = await source.inputValue()
    await source.fill(original + ' $finish;')
    await page.click('#hdl-apply')
    assert.match(await page.textContent('#properties'), /Дополнительные модули/)
    const changed = original.replace('if (en)', 'if (!en)')
    await source.fill(changed)
    await page.click('#hdl-apply')
    const pending = page.waitForEvent('download')
    await page.click('#download')
    const buffer = await readFile(await (await pending).path())
    const doc = JSON.parse(buffer)
    assert.equal(doc.schemaVersion, 12)
    assert.equal(doc.components[0].hdl.source, changed)
    await page.close()
    const fresh = await b.newPage()
    fresh.setDefaultTimeout(12000)
    fresh.on('dialog', (d) => d.accept())
    fresh.on('pageerror', (e) => errors.push(e.message))
    await fresh.goto(process.env.SIM_URL)
    await fresh.click('#offline')
    await fresh.waitForFunction(() => navigator.serviceWorker.controller)
    await fresh.context().setOffline(true)
    await fresh.reload()
    await fresh.setInputFiles('#file', { name: 'own.psim', mimeType: 'application/json', buffer })
    await fresh.click('[data-id=HDL1]')
    assert.equal(await fresh.inputValue('#hdl-source'), changed)
    await fresh.click('#run')
    await fresh.waitForFunction(() => document.querySelector('#status').textContent.includes('Готово ·'))
    const vals = await fresh.locator('#values strong').allTextContents()
    assert.deepEqual(vals.slice(-4), ['0', '0', '0', '0'])
    assert.deepEqual(errors, [])
    console.log(type.name(), 'edited enable held counter at zero after offline reopen')
  } finally {
    await b.close()
  }
}

for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const page = await b.newPage()
    page.setDefaultTimeout(12000)
    page.on('dialog', (d) => d.accept())
    await page.goto(process.env.SIM_URL)
    await page.click('[data-example="vhdl.psim"]')
    await page.click('[data-id=HDL1]')
    const original = await page.inputValue('#hdl-source')
    const upload = (name, code) =>
      page.setInputFiles('#hdl-file', { name, mimeType: 'text/plain', buffer: Buffer.from(code) })
    await upload('bad.vhd', original.replace('rising_edge', 'falling_edge'))
    await page.waitForFunction(() =>
      document.querySelector('#properties').textContent.includes('falling_edge'),
    )
    assert.equal(await page.inputValue('#hdl-source'), original)
    for (const [name, code] of [
      ['my.v', await readFile('experiments/hdl/counter.v', 'utf8')],
      ['user.vhd', original.replace('0001', '0011')],
    ]) {
      await upload(name, code)
      await page.waitForFunction(
        (name) =>
          document.querySelector('#properties strong')?.textContent === name ||
          document.querySelector('#properties').textContent.includes(name),
        name,
      )
      await page.click('#hdl-apply')
      assert.match(await page.textContent('#properties'), /Укажите источник/)
      await page.getByLabel('Источник HDL').fill('Лаборатория')
      await page.getByLabel('Лицензия HDL').fill('CC0')
      await page.click('#hdl-apply')
      const got = page.waitForEvent('download')
      await page.click('#download')
      const buffer = await readFile(await (await got).path())
      const doc = JSON.parse(buffer)
      assert.equal(doc.schemaVersion, 13)
      assert.deepEqual(doc.components[0].hdl.origin, { file: name, source: 'Лаборатория', license: 'CC0' })
      assert.equal(doc.components[0].hdl.source, code)
      const fresh = await b.newPage()
      fresh.setDefaultTimeout(12000)
      await fresh.goto(process.env.SIM_URL)
      await fresh.click('#offline')
      await fresh.waitForFunction(() => navigator.serviceWorker.controller)
      await fresh.context().setOffline(true)
      await fresh.reload()
      await fresh.setInputFiles('#file', { name: 'copy.psim', mimeType: 'application/json', buffer })
      await fresh.waitForSelector('[data-id=HDL1]')
      const numbers = await fresh.evaluate(async (bytes) => {
        const { open } = await import('/project.js')
        const { simulate } = await import('/run.js')
        const r = await simulate(await open(new Uint8Array(bytes)), 1, new AbortController().signal)
        return Array.from({ length: 20 }, (_, i) => {
          const t = r.x.findIndex((x) => x >= 0.0002 + i * 0.00025)
          return r.lines.slice(3).reduce((sum, line, j) => sum + line.values[t] * (1 << j), 0)
        })
      }, Array.from(buffer))
      assert.deepEqual(
        numbers,
        Array.from({ length: 20 }, (_, i) => ((i + 1) * (name === 'my.v' ? 1 : 3)) & 15),
      )
      await fresh.close()
      console.log(type.name(), name, 'offline 20 counts OK')
    }
  } finally {
    await b.close()
  }
}
