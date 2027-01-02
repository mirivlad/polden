import { chromium, firefox } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { transfer } from '../dist/pcb-transfer.js'
import { open } from '../dist/project.js'
import { place } from '../dist/board.js'
import { footprints } from '../dist/footprints.js'
import { inspectCopper } from '../dist/copper.js'
const circuit = await open(await readFile('dist/Examples/divider.psim'))
const board = transfer(circuit)
const [source, r1, r2] = board.parts
assert.deepEqual(
  board.parts.map((p) => p.ref),
  ['V1', 'R1', 'R2'],
)
const res = footprints.find((f) => f.name === 'R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal')
place(r1, res, [1, 2])
place(r2, res, [1, 2])
place(
  source,
  footprints.find((f) => f.name === 'PinHeader_1x02_P2.54mm_Vertical'),
  [1, 2],
)
Object.assign(source, { x: 20, y: 40 })
Object.assign(r1, { x: 60, y: 20 })
Object.assign(r2, { x: 60, y: 60 })
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1540, height: 1040 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(7500)
    page.on('dialog',async dialog=>{
      if(dialog.type()==='confirm'&&dialog.message().includes('свободном режиме'))await dialog.accept()
      else await dialog.dismiss()
    })
    await page.goto(process.env.SIM_URL)
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.goto(new URL('/pcb.html', process.env.SIM_URL).href)
    const load = async (buffer) =>
      page.setInputFiles('#file', { name: 'divider.ppcb', mimeType: 'application/json', buffer })
    const save = async () => {
      const download = page.waitForEvent('download')
      await page.click('#save')
      return readFile(await (await download).path())
    }
    const pad = async (id) => page.click('[data-pad="' + id + '"]')
    const point = async (x, y) => {
      const coords = await page.locator('#board').evaluate(
        (s, [x, y]) => {
          const p = new DOMPoint(x, y).matrixTransform(s.getScreenCTM())
          return [p.x, p.y]
        },
        [x, y],
      )
      await page.mouse.click(...coords)
    }
    await load(Buffer.from(JSON.stringify(board)))
    await page.click('#check-copper')
    assert.match(await page.textContent('#violations'), /осталось соединений 3/)
    await page.selectOption('#angle','free')
    await page.click('#trace')
    await pad('V1.1')
    await pad('V1.2')
    assert.match(await page.textContent('#route-info'), /одной сети/)
    await point(30, 26)
    await page.click('#back')
    await point(20, 20)
    await pad('R1.1')
    await page.click('#trace')
    await pad('R1.2')
    await point(86, 20)
    await point(86, 60)
    await pad('R2.1')
    await page.selectOption('#layer', 'B.Cu')
    await page.click('#trace')
    await pad('R2.2')
    await point(65, 70)
    await point(20, 70)
    await pad('V1.2')
    assert.equal(await page.locator('[data-track]').count(), 3)
    await page.click('#copper summary')
    await page.selectOption('#tracks', '1')
    await page.click('#retrace')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('[data-track]').count(), 3)
    await page.selectOption('#ref', 'R2')
    await page.click('#turn')
    await page.click('#turn')
    await page.fill('#x', '65')
    await page.press('#x', 'Tab')
    await page.selectOption('#tracks', '1')
    await page.click('#retrace')
    await point(85, 20)
    await point(85, 60)
    await pad('R2.1')
    await page.click('#mechanics summary')
    await page.fill('#width', '115')
    await page.press('#width', 'Tab')
    await page.click('#mechanics summary')
    await page.click('#check-copper')
    const bytes = await save()
    const b = JSON.parse(bytes)
    assert.equal(b.format, 'polden.pcb/3')
    assert.equal(b.width, 115)
    assert.equal(b.parts[2].x, 65)
    assert.deepEqual(
      b.parts.map((p) => p.pins),
      board.parts.map((p) => p.pins),
    )
    assert.deepEqual(
      b.tracks.map((t) => t.layer),
      ['F.Cu', 'F.Cu', 'B.Cu'],
    )
    assert.deepEqual(b.tracks[0].bends, [{ x: 20, y: 20 }])
    assert.deepEqual(inspectCopper(b), { pending: [], errors: [] })
    await page.reload()
    await load(bytes)
    await page.waitForSelector('[data-track]')
    assert.deepEqual(JSON.parse(await save()), b)
    assert.match(await page.textContent('#violations'), /нарушений 0 · осталось соединений 0/)
    assert.equal(await page.locator('#board path:not([data-track])').count(), 0)
    if (process.env.SIM_SCREEN) await writeFile(process.env.SIM_SCREEN + '-' + type.name() + '.ppcb', bytes)
    if (process.env.SIM_SCREEN)
      await page.screenshot({ path: process.env.SIM_SCREEN + '-' + type.name() + '.png' })
    await page.click('#copper summary')
    await page.selectOption('#tracks', '0')
    await page.click('#remove-track')
    assert.equal(await page.locator('#board path:not([data-track])').count(), 1)
    assert.match(await page.textContent('#violations'), /осталось соединений 1/)
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'divider: rotate, move, route, re-route, reject short, both layers, offline round trip, delete',
    )
  } finally {
    await browser.close()
  }
}
