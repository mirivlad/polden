import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const full = process.env.ASSEMBLE_SHEET
const source = JSON.parse(await readFile(full || 'dist/Examples/z80-pages.psim'))
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  const page = await browser.newPage({ viewport: { width: 2080, height: 1240 } })
  page.setDefaultTimeout(11000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('dialog', (d) => d.accept())
  const click = (id) => page.click('#' + id)
  const select = (id) => page.click('.component[data-id=' + id + ']')
  async function save() {
    const wait = page.waitForEvent('download')
    await click('download')
    return readFile(await (await wait).path())
  }
  async function run(expected) {
    await click('power')
    await page.waitForFunction(() => document.querySelector('#z-reg').textContent.includes('HALT'))
    await page.fill('#z-address', 'C000')
    await page.waitForFunction(() => document.querySelector('#z-memory').textContent.startsWith('C000'))
    const regs = await page.textContent('#z-reg')
    const map = await page.textContent('#z-map')
    if (expected) {
      assert.match(regs, /AF A5/)
      assert.match(await page.textContent('#z-memory'), /^C000  7F/)
      assert.match(map, expected)
    } else assert.doesNotMatch(regs, /AF A5/)
    return map
  }
  try {
    await page.goto(process.env.SIM_URL)
    await click('create')
    await click('toggle')
    if (full) for (let i = 0; i < 5; i++) await click('minus')
    const counts = new Map()
    const rect = await page.locator('#sheet').boundingBox()
    for (const [index, c] of source.components.entries()) {
      if (c.part) {
        await click('part-open')
        await page.fill('#part-query', c.part.marking)
        await click('part-place')
      } else {
        if (!(await page.locator('#lab[open]').count())) await click('lab summary')
        await page.click('[data-lab=' + c.model + ']')
      }
      await page.mouse.click(
        rect.x + rect.width / 2 + (full ? ((index % 6) - 2.5) * 270 : ((index % 5) - 2) * 340),
        rect.y + rect.height / 2 + (full ? (Math.floor(index / 6) - 2.5) * 182 : index < 5 ? -240 : 240),
      )
      const prefix = ['TTL', 'NAND4', 'DEC138'].includes(c.model)
        ? 'DD'
        : c.model === 'ZCPU'
          ? 'CPU'
          : c.model
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
      await select(prefix + counts.get(prefix))
      await click('edit-pins')
      const lookup = (role) => source.labels.find((l) => l.at === c.id + '.' + role)?.text
      if (c.part) {
        const keys = Object.keys(c.part.behavior.ports).sort(
          (a, b) => c.part.behavior.ports[a] - c.part.behavior.ports[b],
        )
        await click('pin-list summary')
        if (index === 0) {
          await page.fill('#pin-sequence', 'VCC GND')
          await click('pin-apply')
          assert.match(await page.textContent('#pin-labels output'), /40/)
        }
        await page.fill('#pin-sequence', keys.map((k) => lookup(k) || '–').join(' '))
        await click('pin-apply')
      } else {
        for (const pin of await page.locator('#pin-labels input').all())
          await pin.fill(lookup(await pin.getAttribute('name')))
      }
      await click('pin-labels button[type=submit]')
      await page.waitForSelector('#pin-labels', { state: 'hidden' })
    }
    await select('ROM1')
    if (full) {
      const offset = page.getByLabel('Смещение образа, байт')
      await offset.fill('32768')
      await offset.press('Enter')
    }
    await page.setInputFiles('#rom-file', {
      name: 'own.rom',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(source.resources[0].data, 'base64'),
    })
    await page.waitForFunction(() =>
      document.querySelector('#properties select')?.selectedOptions[0]?.textContent.includes('own'),
    )
    await click('erc')
    assert.doesNotMatch(await page.textContent('#issues'), /Ошибка/)
    if (full) {
      await run(/C000 → RAM2:78080 · банк 31/)
      assert.deepEqual(errors, [])
      console.log(type.name(), source.components.length, 'components built from blank, RAM2:78080 OK')
      continue
    }
    const expected = /C000 → RAM2:7C000/
    await run(expected)
    const sheet = page.locator('#sheet')
    const view = await sheet.getAttribute('viewBox')
    await sheet.hover()
    await page.mouse.wheel(0, -100)
    await page.waitForFunction(
      (old) => document.querySelector('#sheet').getAttribute('viewBox') !== old,
      view,
    )
    const zoomed = await sheet.getAttribute('viewBox')
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(800, 500, { steps: 4 })
    await page.mouse.up({ button: 'middle' })
    assert.notEqual(await sheet.getAttribute('viewBox'), zoomed)
    await click('device-fit')
    assert.equal(await sheet.getAttribute('viewBox'), view)
    await click('leave')
    await select('DD4')
    await page.getByText('Паспорт и выводы…', { exact: true }).click()
    await click('part-compare')
    await page.fill('#part-query', 'SN74LS174N')
    await click('part-replace')
    const saved = await save()
    assert.equal(JSON.parse(saved).schemaVersion, 10)
    await page.reload()
    await page.waitForSelector('#projects[open]')
    await page.setInputFiles('#file', { name: 'saved.psim', mimeType: 'application/json', buffer: saved })
    await page.waitForSelector('[data-id=DD4]')
    assert.deepEqual(await save(), saved)
    await run(expected)
    await click('leave')
    if (process.env.MEMORY_PROJECT) {
      await page.setInputFiles('#file', process.env.MEMORY_PROJECT)
      await page.waitForSelector('[data-id=DD13]')
      for (const name of ['S512', 'GND', 'S512']) {
        await select('DD28')
        await click('edit-pins')
        await page.fill('#pin-labels input[name=a18]', name)
        await click('pin-labels button[type=submit]')
        await run(name === 'S512' ? /DD28:78080/ : null)
        if (process.env.SHOT && type === chromium)
          await page.screenshot({ path: process.env.SHOT + name + '.png' })
        await click('leave')
      }
    }
    assert.deepEqual(errors, [])
    console.log(type.name(), 'from blank, own ROM, all pages, replacement and reopening OK')
  } catch (e) {
    console.log(
      (await page.textContent('#issues')).slice(0, 320),
      await page.textContent('#z-reg'),
      await page.locator('#z-map').allTextContents(),
    )
    throw e
  } finally {
    await browser.close()
  }
}
