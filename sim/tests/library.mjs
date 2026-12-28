import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const url = process.env.SIM_URL
for (const browser of [chromium, firefox]) {
  const b = await browser.launch()
  try {
    let p
    const errors = []
    async function profile() {
      p = await b.newPage({ viewport: { width: 1160, height: 800 } })
      p.setDefaultTimeout(7500)
      p.on('dialog', (d) => d.accept())
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(url)
      await openRC(p)
      await p.waitForSelector('#values strong').catch(async (e) => {
        console.error(
          await p.locator('#status').textContent(),
          await p.locator('#issues').textContent(),
          errors,
        )
        throw e
      })
    }
    const click = (id) => p.click('#' + id)
    const menu = async (id) => {
      await click(id === 'offline' ? 'choose' : 'filemenu summary')
      await click(id)
    }
    const pin = (key) => p.click('[data-pin="' + key + '"]')
    const download = async (loc) => {
      const pending = p.waitForEvent('download')
      await loc.click()
      return readFile(await (await pending).path())
    }
    const save = () => download(p.locator('#download'))
    const row = (label) => p.locator('#library-list > div').filter({ hasText: label })
    const action = (label, name) => row(label).getByRole('button', { name, exact: true })
    const place = async (x, y) => {
      const box = await p.locator('#sheet').boundingBox()
      await p.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2 + y)
    }
    const run = async () => {
      await click('run')
      await p.waitForSelector('#values strong').catch(async (e) => {
        console.error(
          await p.locator('#status').textContent(),
          await p.locator('#issues').textContent(),
          errors,
        )
        throw e
      })
      return p.locator('#values strong').allTextContents()
    }
    const metadata = async (version) => {
      await p.fill('#library-name', 'Делитель')
      await p.fill('#library-version', version)
      await p.fill('#library-source', 'СИМ')
      await p.fill('#library-license', 'CC0')
      await p.click('#library-form button.active')
      await action('Делитель · ' + version, 'На лист').waitFor()
    }
    await profile()
    await click('choose')
    await click('divider')
    await p.click('[data-id=R1]')
    await p.keyboard.down('Shift')
    await place(160, 0)
    await p.keyboard.up('Shift')
    await click('library')
    await click('from-sheet')
    const inputs = p.locator('#block-nodes input')
    for (const [i, name] of ['input', 'common', 'out'].entries()) await inputs.nth(i).fill(name)
    await metadata('1')
    const card = await download(action('Делитель · 1', 'SPICE ↓'))
    assert.match(card.toString(), /R1 input out 1000/)
    await p.keyboard.press('Escape')
    await menu('new')
    for (const [m, y] of [
      ['V', -100],
      ['G', 100],
    ]) {
      await p.click('[data-model=' + m + ']')
      await place(-200, y)
    }
    for (const y of [-100, 100]) {
      await click('library')
      await action('Делитель · 1', 'На лист').click()
      await place(80, y)
    }
    for (const i of [1, 2]) {
      await pin('V1.p')
      await pin('X' + i + '.input')
      await pin('G1.g')
      await pin('X' + i + '.common')
      await click(i === 1 ? 'A' : 'B')
      await pin('X' + i + '.out')
    }
    await pin('V1.n')
    await pin('G1.g')
    await place(80, 100)
    await p.fill('#properties input:first-of-type >> nth=0', '4 кОм')
    await p.locator('#properties input').first().press('Enter')
    assert.deepEqual(await run(), ['2,5 В', '1 В'])
    const bytes = await save()
    assert.equal(JSON.parse(bytes).schemaVersion, 3)
    await click('library')
    await click('import-spice')
    await p.setInputFiles('#spice-file', {
      name: 'v2.lib',
      mimeType: 'text/plain',
      buffer: Buffer.from(card.toString().replace('out 1000', 'out 3000')),
    })
    await metadata('2')
    await action('Делитель · 2', 'В проект').click()
    await p.keyboard.press('Escape')
    await place(80, -100)
    await p.selectOption('#properties select', { index: 1 })
    assert.deepEqual(await run(), ['1,25 В', '1 В'])
    await click('undo')
    assert.deepEqual(await run(), ['2,5 В', '1 В'])
    await p.close()
    await profile()
    await menu('offline')
    await p.waitForFunction(() => navigator.serviceWorker.controller)
    await p.context().setOffline(true)
    await p.reload()
    await openRC(p)
    await p.waitForSelector('#values strong').catch(async (e) => {
      console.error(
        await p.locator('#status').textContent(),
        await p.locator('#issues').textContent(),
        errors,
      )
      throw e
    })
    assert.equal(
      await p.evaluate(() => Object.keys(localStorage).filter((k) => k !== 'polden-sim:recent').length),
      0,
    )
    await p.setInputFiles('#file', { name: 'pair.psim', mimeType: 'application/json', buffer: bytes })
    await p.waitForSelector('[data-id=X1]')
    assert.deepEqual(await run(), ['2,5 В', '1 В'])
    assert.deepEqual(await save(), bytes)
    await click('library')
    await action('2N3904', 'В проект').click()
    await p.keyboard.press('Escape')
    const npn = JSON.parse(await save()).resources.find((r) => r.name === '2N3904.json')
    const curves = await p.evaluate(async (r) => {
      const { blank } = await import('/project.js')
      const { simulate } = await import('/run.js')
      const points = []
      for (const ic of [0.001, 0.01]) {
        const project = blank()
        project.resources.push(r)
        project.components = [
          ['Q1', 'Q'],
          ['V1', 'V', 1],
          ['I1', 'I', ic / 170],
          ['G1', 'G'],
        ].map(([id, model, value], i) => ({
          id,
          model,
          x: i * 120,
          y: 0,
          turn: 0,
          params: value ? { value } : {},
        }))
        project.components[0].modelResource = r.id
        project.wires = [
          ['Q1.c', 'V1.p'],
          ['V1.n', 'G1.g'],
          ['Q1.e', 'G1.g'],
          ['I1.p', 'G1.g'],
          ['I1.n', 'Q1.b'],
        ].map(([a, b], i) => ({ id: 'W' + i, a, b, bends: [] }))
        project.probes = [
          { id: 'A', at: 'V1.n', quantity: 'A', reference: null },
          { id: 'B', at: 'Q1.b', quantity: 'V', reference: null },
        ]
        const measure = async () =>
          (await simulate(project, 1, new AbortController().signal)).lines.map((l) => l.values[0])
        const [current] = await measure()
        project.components[1].params.value = 5
        const [, vbe] = await measure()
        points.push([current / (ic / 170), vbe])
      }
      return points
    }, npn)
    for (const [i, [gain, vbe]] of curves.entries()) {
      assert(gain >= (i ? 100 : 70) && gain <= 300)
      assert(Math.abs(vbe - [0.64, 0.7][i]) < 0.025)
    }
    assert.deepEqual(errors, [])
    console.log(browser.name(), 'two instances, import, update, undo, offline OK. 2N3904 hFE and VBE', curves)
  } catch (e) {
    console.error(e)
    throw e
  } finally {
    await b.close()
  }
}
