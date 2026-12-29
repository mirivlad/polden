import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1540, height: 980 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('dialog', (d) => d.accept())
    await page.goto(process.env.SIM_URL)
    const click = (id) => page.click('#' + id)
    const edit = async (labels) => {
      await page.click('.component[data-id=RGB1]')
      await click('edit-pins')
      for (const [key, name] of Object.entries(labels))
        await page.fill('#pin-labels input[name=' + key + ']', name)
      await click('pin-labels button[type=submit]')
    }
    const check = async (broken = false) => {
      await click('power')
      await page.waitForFunction(() =>
        document.querySelector('#rgb-panel output')?.textContent.includes('VS'),
      )
      await click('play')
      await page.waitForSelector('#advance:enabled')
      await click('z-analyze')
      await page.waitForSelector('#logic-results output')
      const outputs = await page.locator('#logic-results output').allTextContents()
      assert.match(outputs[0], /3,2 кГц/)
      const message = await page.textContent('.rgb-status')
      if (broken) {
        assert.match(message, /Нет синхронизации · VS/)
        assert.equal(outputs[1], '0')
      } else {
        assert.match(outputs[1], /50 Гц/)
        assert.match(message, /32 × 32 · HS 3,2 кГц · VS 50 Гц/)
        for (const selector of ['#rgb-panel canvas', '#sheet .rgb-screen']) {
          const pixels = await page
            .locator(selector)
            .evaluate((c) => Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data))
          assert.equal(pixels.length, 4096)
          for (let y = 0; y < 32; y++)
            for (let x = 0; x < 32; x++) {
              const start = (32 * y + x) * 4
              const level = y < 16 ? 200 : 255
              const expected = [8, 16, 4].map((bit) => (x & bit ? level : 0))
              assert.deepEqual(pixels.slice(start, start + 4), [...expected, 255])
            }
        }
      }
      await click('leave')
    }
    // Remove the example monitor and all of its connections, then attach a new instrument in the editor.
    const project = JSON.parse(await readFile('dist/Examples/z80-rgb.psim'))
    project.components = project.components.filter((c) => c.model !== 'RGB')
    project.labels = project.labels.filter((l) => !l.at.startsWith('RGB1.'))
    await page.setInputFiles('#file', {
      name: 'raster.psim',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    })
    await page.waitForSelector('[data-id=DD4]')
    await click('fit')
    await click('lab summary')
    await page.click('[data-lab=RGB]')
    const pos = await page.locator('#sheet').evaluate((svg) => {
      const pt = new DOMPoint(580, 580).matrixTransform(svg.getScreenCTM())
      return { x: pt.x, y: pt.y }
    })
    await page.mouse.click(pos.x, pos.y)
    await click('fit')
    await edit({ pclk: 'PCLK', hs: 'HS', vs: 'GND', r: 'RED', g: 'GREEN', b: 'BLUE', i: 'BRIGHT' })
    await check(true)
    await edit({ vs: 'VS' })
    await check()
    const download = page.waitForEvent('download')
    await click('download')
    const buffer = await readFile(await (await download).path())
    assert(JSON.parse(buffer).components.find((c) => c.model === 'RGB').lab)
    await page.reload()
    await page.waitForSelector('#projects[open]')
    await page.setInputFiles('#file', { name: 'again.psim', mimeType: 'application/json', buffer })
    await page.waitForSelector('[data-id=RGB1]')
    await check()
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'RGBI instrument from lab, VS fault, analyzer, all pixels on both screens, reopen OK',
    )
  } finally {
    await browser.close()
  }
}
