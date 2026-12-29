import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const source = JSON.parse(await readFile('dist/Examples/z80-screen.psim'))
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const errors = []
    const fresh = async () => {
      const page = await browser.newPage({ viewport: { width: 1960, height: 1260 } })
      page.setDefaultTimeout(15000)
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('dialog', (d) => d.accept())
      await page.goto(process.env.SIM_URL)
      return page
    }
    let page = await fresh()
    const click = (id) => page.click('#' + id)
    const select = (id) => page.click('.component[data-id=' + id + ']')
    const submit = () => click('pin-labels button[type=submit]')
    await click('create')
    await click('toggle')
    for (let i = 0; i < 4; i++) await click('minus')
    for (const c of source.components) {
      if (c.part) {
        await click('part-open')
        await page.fill('#part-query', c.part.marking)
        await click('part-place')
      } else if (c.lab) {
        if (!(await page.locator('#lab[open]').count())) await click('lab summary')
        await page.click('[data-lab=' + c.model + ']')
      } else await page.click('[data-model=' + c.model + ']')
      const pos = await page.locator('#sheet').evaluate(
        (svg, { x, y }) => {
          const pt = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM())
          return [pt.x, pt.y]
        },
        { x: c.x, y: c.y },
      )
      await page.mouse.click(...pos)
      await select(c.id)
      if (c.model === 'ZGEN') {
        const frequency = page.getByLabel('Частота', { exact: false }).first()
        await frequency.fill(String(c.params.frequency))
        await frequency.press('Enter')
      }
      await click('edit-pins')
      const lookup = (k) => source.labels.find((l) => l.at === c.id + '.' + k)?.text
      if (c.part) {
        const ports = c.part.behavior.ports
        const keys = Object.keys(ports).sort((a, b) => ports[a] - ports[b])
        await click('pin-list summary')
        await page.fill('#pin-sequence', keys.map((k) => lookup(k) || '–').join(' '))
        await click('pin-apply')
      } else {
        for (const pin of await page.locator('#pin-labels input').all())
          await pin.fill(lookup(await pin.getAttribute('name')))
      }
      await submit()
    }
    await select('ROM1')
    await page.setInputFiles('#rom-file', {
      name: 'own.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(source.resources[0].data, 'base64'),
    })
    await page.waitForFunction(() =>
      document.querySelector('#properties select')?.selectedOptions[0]?.textContent.includes('own'),
    )
    await click('erc')
    assert.doesNotMatch(await page.textContent('#issues'), /Ошибка/)
    async function check(broken) {
      await click('power')
      await page.fill('#z-address', '4001')
      const path = broken ? 'RAM1:00000' : 'RAM1:00001'
      await page.waitForFunction(
        (path) => document.querySelector('#z-map').textContent.includes('V 0001 → ' + path),
        path,
      )
      assert.match(await page.textContent('#z-map'), /Щуп 4001 → RAM1:00001/)
      if (broken) return
      await page.fill('#z-address', '5C00')
      await page.waitForFunction(
        () => /^5C00  A5 [0-9A-F]{2} FF/.test(document.querySelector('#z-memory').textContent),
        null,
        { timeout: 100000 },
      )
      await page.waitForFunction(() =>
        document.querySelector('.tone-meter output').textContent.includes('15/15'),
      )
      assert.match(await page.textContent('.rgb-status'), /320 × 240 · HS 15,625 кГц · VS 50,0801 Гц/)
      const count = (await page.textContent('#z-memory')).slice(9, 11)
      await page.waitForFunction(
        (old) => document.querySelector('#z-memory').textContent.slice(9, 11) !== old,
        count,
      )
      await page.click('#inputs [data-contact="MATRIX1.1"]', { modifiers: ['Shift'] })
      await page.waitForFunction(() =>
        /^5C00  A5 .. FD/.test(document.querySelector('#z-memory').textContent),
      )
      for (const sel of ['#rgb-panel canvas', '#sheet .rgb-screen']) {
        await page.waitForFunction((sel) => {
          const c = document.querySelector(sel)
          const data = c.getContext('2d').getImageData(0, 0, 320, 240).data
          const at = (x, y) => data.slice((320 * y + x) * 4, (320 * y + x) * 4 + 3).join()
          return (
            at(0, 0) === '200,0,200' &&
            at(32, 24) === '255,255,255' &&
            at(33, 24) === '0,0,0' &&
            at(47, 24) === '255,255,255'
          )
        }, sel)
      }
      await click('leave')
    }
    for (const name of ['GND', 'V0']) {
      await select('DD3')
      await click('edit-pins')
      await page.fill('#pin-labels input[name=b0]', name)
      await submit()
      if (name === 'GND') {
        await check(true)
        await click('leave')
      }
    }
    await check(false)
    const wait = page.waitForEvent('download')
    await click('download')
    const buffer = await readFile(await (await wait).path())
    await page.context().close()
    page = await fresh()
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    await page.setInputFiles('#file', { name: 'saved.psim', mimeType: 'application/json', buffer })
    await page.waitForSelector('[data-id=SCAN1]')
    await check(false)
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      '48 KiB built from blank, mux probe, user ROM, IRQ, RGBI, input, tone, offline OK',
    )
  } finally {
    await browser.close()
  }
}
