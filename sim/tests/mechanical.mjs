import { chromium, firefox } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { open } from '../dist/project.js'
import { transfer } from '../dist/pcb-transfer.js'
const initial = transfer(await open(await readFile('dist/Examples/z80-chips.psim')))
for (const type of [chromium, firefox]) {
  const browser = await type.launch(
    type === firefox && process.env.CAD_URL
      ? { headless: false }
      : {
          args:
            type === chromium
              ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
              : [],
        },
  )
  try {
    const page = await browser.newPage({ viewport: { width: 1480, height: 940 } })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const use = (buffer) =>
      page.setInputFiles('#file', { name: 'z80.ppcb', mimeType: 'application/json', buffer })
    const download = async (selector) => {
      const got = page.waitForEvent('download')
      await page.click(selector)
      return readFile(await (await got).path())
    }
    await page.goto(new URL('/pcb.html', process.env.SIM_URL).href)
    await use(Buffer.from(JSON.stringify(initial)))
    await page.click('#mechanics summary')
    const edit = async (locator, value) => {
      await locator.fill(String(value))
      await locator.press('Tab')
    }
    for (const [x, y] of [
      [5, 5],
      [115, 5],
      [115, 75],
      [5, 75],
    ]) {
      await page.click('#add-hole')
      const row = page.locator('#holes .sizes').last()
      await edit(row.locator('[name=x]'), x)
      await edit(row.locator('[name=y]'), y)
    }
    await page.click('#add-port')
    const y = page.locator('#connectors [name=y]')
    await edit(y, 5)
    assert.ok(await page.isDisabled('#cad'))
    await edit(y, 18)
    await page.locator('#cad:enabled').waitFor()
    const data = await download('#save')
    const project = JSON.parse(data)
    assert.equal(project.format, 'polden.pcb/2')
    assert.deepEqual(project.nets, initial.nets)
    await page.reload()
    await use(data)
    await page.click('#mechanics summary')
    assert.equal(await y.inputValue(), '18')
    const model = await download('#cad')
    const json = JSON.parse(model)
    assert.equal(json.features.length, 4)
    assert.equal(json.features[1].params.regions[0].loops, 5)
    if (process.env.SIM_SCREEN) {
      await page.screenshot({ path: process.env.SIM_SCREEN + '-' + type.name() + '.png' })
      await writeFile(process.env.SIM_SCREEN + '.fshape', model)
      await writeFile(process.env.SIM_SCREEN + '.ppcb', data)
    }
    if (process.env.CAD_URL) {
      await page.goto(process.env.CAD_URL)
      await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 240000 })
      await page.click('#launch-cad')
      await page.waitForFunction(() => document.body.dataset.status === 'Готово')
      await page.setInputFiles('#file', { name: 'board.fshape', mimeType: 'application/json', buffer: model })
      await page.waitForFunction(
        () =>
          Number(document.body.dataset.volume) > 0 ||
          document.querySelector('#errors').textContent.trim().length,
      )
      assert.equal((await page.textContent('#errors')).trim(), '')
      const volume = Number(await page.getAttribute('body', 'data-volume'))
      assert.ok(
        Math.abs(volume - ((120 * 80 - 4 * Math.PI * 1.6 ** 2) * 1.6 + 12 * 16 * 10)) < 0.01,
        String(volume),
      )
      if (process.env.SIM_SCREEN)
        await page.screenshot({ path: process.env.SIM_SCREEN + '-cad-' + type.name() + '.png' })
      console.log('CAD volume', volume)
    }
    assert.deepEqual(errors, [])
    console.log(type.name(), 'four holes, connector clearance, transfer, CAD export')
  } finally {
    await browser.close()
  }
}
