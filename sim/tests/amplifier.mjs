import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The independent circuit and the small-signal calculation are in amplifier-reference.py.
function close(actual, expected, tolerance) {
  assert(Math.abs(actual - expected) < tolerance, actual + ' vs ' + expected + ' ± ' + tolerance)
}
let transferred
for (const browser of [chromium, firefox]) {
  const b = await browser.launch()
  let p
  try {
    const errors = []
    const profile = async () => {
      p = await b.newPage({ viewport: { width: 1366, height: 840 } })
      p.setDefaultTimeout(10000)
      p.on('dialog', (d) => d.accept())
      p.on('pageerror', (err) => errors.push(err.message))
      await p.goto(process.env.SIM_URL)
      await openRC(p)
      await p.waitForSelector('#values strong')
    }
    const click = (id) => p.click('#' + id)
    async function download(id) {
      const file = p.waitForEvent('download')
      await click(id)
      return readFile(await (await file).path())
    }
    async function run(mode, variant) {
      if ((await p.inputValue('#mode')) !== mode) await p.selectOption('#mode', mode)
      if (variant) {
        await click('variants')
        await p
          .locator('#variant-list > div')
          .filter({ hasText: variant })
          .getByRole('button', { name: 'Пуск' })
          .click()
      } else await click('run')
      await p.waitForSelector('#values strong', { timeout: 22000 })
      assert.equal(await p.isVisible('#variant-result'), Boolean(variant))
      if (variant) assert.equal(await p.textContent('#variant-result'), 'Вариант · ' + variant)
      const rows = (await download('csv')).toString().trim().split(/\r?\n/)
      assert.match(rows.shift(), /A \(В\),B \(В\)/)
      return rows.map((row) => row.split(',').map(Number))
    }
    async function change(id, value) {
      await p.click('[data-id="' + id + '"] rect')
      const input = p.locator('#properties input').first()
      await input.fill(value)
      await input.press('Enter')
    }
    await profile()
    await click('choose')
    await p.click('[data-example="amplifier.psim"]')
    await p.waitForSelector('[data-id=X1]')
    for (const id of ['V1', 'Vsin1', 'R3']) {
      await p.click('[data-id="' + id + '"] rect')
      await click('owner')
      await p.waitForSelector('[data-id="' + id + '"].lab')
    }
    const bytes = await download('download')
    transferred ??= bytes
    assert.deepEqual(bytes, transferred)
    const project = JSON.parse(bytes)
    assert.deepEqual(
      project.experiments.map((e) => e.mode),
      ['op', 'tran', 'ac'],
    )
    assert.equal(project.resources.length, 2)
    assert.equal(
      project.components.find((c) => c.id === 'Q1').modelResource,
      project.resources.find((r) => r.name === '2N3904.json').id,
    )
    const op = await run('op')
    close(op[0][2], 7.440001, 0.001)
    await change('X1', '470k')
    const fault = (await run('op'))[0][2]
    assert(fault > 11.99)
    // Move the collector probe to the base to diagnose the loss of bias.
    await click('B')
    await p.click('[data-pin="Q1.b"]')
    const base = (await run('op'))[0][2]
    close(base, 0.25, 0.001)
    await click('undo')
    await click('undo')
    assert.deepEqual(await run('op'), op)
    await p.context().close()

    // Import the same bytes in both browsers, with empty personal libraries and network disabled.
    await profile()
    await click('choose')
    await click('offline')
    await p.waitForFunction(() => navigator.serviceWorker.controller)
    await p.context().setOffline(true)
    await p.reload()
    await openRC(p)
    await p.waitForSelector('#values strong')
    assert.equal(
      await p.evaluate(() => Object.keys(localStorage).filter((k) => k !== 'polden-sim:recent').length),
      0,
    )
    await p.setInputFiles('#file', { name: 'copy.psim', mimeType: 'application/json', buffer: transferred })
    await p.waitForSelector('[data-id=X1]')
    assert.deepEqual(await download('download'), transferred)
    assert.deepEqual(await run('op'), op)
    const curve = await run('ac')
    assert.equal(await p.inputValue('#settings select'), 'Vsin1')
    const midband = curve.find(([f]) => Math.abs(f - 1000) < 0.001)[1]
    close(midband, 2.416561, 0.012)
    await click('response')
    assert.match(await p.textContent('#band-source'), /Vsin1 .*1 В/)
    await p.fill('#frequency', '0')
    assert.equal(await p.locator('#bandwidth tbody tr').count(), 0)
    await p.fill('#frequency', '1 кГц')
    const report = await p.locator('#bandwidth tbody tr').first().locator('td').allTextContents()
    assert.equal(report[0], 'A')
    assert.match(report[2], / Гц$/)
    assert.match(report[3], / кГц$/)
    const numeric = report.slice(1).map((s) => parseFloat(s.replace(',', '.')))
    close(numeric[0], midband, 0.0001)
    close(numeric[1], 25.35129, 0.125)
    close(numeric[2] * 1000, 29241.524, 146)
    await p.keyboard.press('Escape')

    const variations = []
    const baseline = await download('download')
    for (const name of [
      'Нагрузка 1 кОм',
      'Коллектор −5 %',
      'Коллектор +5 %',
      'Эмиттер −5 %',
      'Эмиттер +5 %',
    ]) {
      variations.push((await run('ac', name)).find(([f]) => Math.abs(f - 1000) < 0.001)[1])
    }
    assert.deepEqual(await download('download'), baseline)
    for (const [i, expected] of [0.74823, 2.3246, 2.50626, 2.54359, 2.30162].entries())
      close(variations[i], expected, 0.001)
    assert.deepEqual(await run('ac'), curve)
    const spans = []
    for (const [amplitude, reference] of [
      [0.1, 0.483357],
      [1.5, 7.038029],
      [1.6, 7.315317],
    ]) {
      const name = amplitude === 0.1 ? undefined : 'Вход ' + String(amplitude).replace('.', ',') + ' В'
      const trace = await run('tran', name)
      close(trace.at(-1)[0], 0.12, 1e-8)
      const tail = trace.filter(([time]) => time >= 0.115).map(([, v]) => v)
      const span = Math.max(...tail) - Math.min(...tail)
      close(span, reference, reference * 0.005)
      spans.push(span)
    }
    assert(spans[1] / (3 * midband) > 0.95 && spans[2] / (3.2 * midband) < 0.95)
    await click('variants')
    await p.click('#variant-list .active')
    await p.fill('#variant-name', 'Две замены')
    const set = (id, value) =>
      p.locator('#variant-values label').filter({ hasText: id }).locator('input').fill(value)
    await set('R3', '-1')
    await p.click('#variant-form .active')
    assert.match(await p.textContent('#variant-message'), /R3/)
    await set('R3', '1k')
    await set('C1', '2u')
    await p.click('#variant-form .active')
    const row = p.locator('#variant-list > div').filter({ hasText: 'Две замены' })
    await row.getByText('Изменить').click()
    await set('C1', '3u')
    await p.click('#variant-form .active')
    await p.keyboard.press('Escape')
    const updated = JSON.parse(await download('download'))
    assert.deepEqual(updated.variants.at(-1).values, { R3: 1000, C1: 3e-6 })
    await click('variants')
    await row.getByText('Удалить').click()
    await p.keyboard.press('Escape')
    assert.deepEqual(JSON.parse(await download('download')).variants, project.variants)
    await click('B')
    await click('terminals')
    await p.selectOption('#terminal', 'Vsin1.p')
    await click('apply')
    const before = JSON.parse(await download('download'))
    await click('power')
    const elapsed = async (ms) =>
      p.waitForFunction(
        (ms) => {
          const value = document.getElementById('elapsed').textContent
          return value.includes('мс') && parseFloat(value.replace(',', '.')) >= ms
        },
        ms,
        { timeout: 45000 },
      )
    await elapsed(120)
    const meter = async () => p.locator('#meter p').allTextContents()
    const readings = await meter()
    console.log(browser.name(), 'live 1 kHz', readings)
    assert.equal(readings.length, 2)
    assert.match(readings[0], /A · 24[01].*мВ · Кг/)
    assert.match(readings[1], /B · (99|100).*мВ/)
    async function setSource(id, value) {
      const target = p.locator('[data-source="' + id + '"]')
      await target.fill(value)
      await target.press('Tab')
      await p.waitForFunction(
        (value) => document.querySelector('#journal li:last-child')?.textContent.includes('→ ' + value),
        value,
      )
    }
    await setSource('Vsin1', '2000')
    await setSource('R3', '1000')
    await p.waitForFunction(() => /A · 7[3456].*мВ/.test(document.querySelector('#meter').textContent))
    console.log(browser.name(), 'live 2 kHz, 1 kOhm', await meter())
    assert.equal(await p.locator('#values strong').count(), 2)
    await click('leave')
    assert.deepEqual(JSON.parse(await download('download')), before)
    await click('filemenu summary')
    const device = JSON.parse(await download('device-only'))
    assert.deepEqual(
      device.components,
      before.components.filter((c) => !c.lab),
    )
    assert.deepEqual(JSON.parse(await download('download')), before)
    assert.deepEqual(errors, [])
    console.log(browser.name(), { op, fault, base, report, variations, spans })
  } catch (e) {
    console.error(await p.locator('#status').textContent(), await p.locator('#issues').textContent())
    throw e
  } finally {
    await b.close()
  }
}
