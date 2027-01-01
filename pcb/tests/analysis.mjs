import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { mouse } from './mouse.mjs'
import { readRouting } from '../dist/kicad.js'
import { graphics } from '../dist/profiles.js'
const samples = [
  ['R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', '10k'],
  ['D_DO-41_SOD81_P10.16mm_Horizontal', '1N4007'],
  ['CP_Radial_D5.0mm_P2.50mm', '10 µF'],
  ['LED_D5.0mm', 'Красный'],
  ['DIP-8_W7.62mm', 'NE555'],
  ['PinHeader_1x02_P2.54mm_Vertical', 'Питание'],
  ['TO-92', 'Q'],
  ['TO-220-3_Vertical', '7805'],
]
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const { screen, shot, drag } = mouse(page, type)
    const click = async (x, y) => page.mouse.click(...(await screen(x, y)))
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(process.env.PCB_URL)
    const save = async (id, file) => {
      const dl = page.waitForEvent('download')
      await page.click('#' + id)
      const result = await dl
      if (process.env.PCB_SHOTS) await result.saveAs(process.env.PCB_SHOTS + '/' + type.name() + '-' + file)
      return readFile(await result.path(), 'utf8')
    }
    for (const [name, value] of samples) {
      await page.click('#add-part')
      await page.fill('#search', name)
      await page.selectOption('#parts', name)
      await page.fill('#marking', value)
      await page.click('#part-apply')
    }
    assert.equal(await page.locator('[data-art]').count(), 8)
    assert.match(await page.textContent('#totals'), /нарушений 2/)
    await page.click('#copper summary')
    await page.fill('#diameter', '1.45')
    await page.click('#rules')
    await page.click('#copper summary')
    assert.match(await page.textContent('#totals'), /нарушений 0/)
    await shot('families')
    await drag([3, 5], [98, 55])
    await page.click('#turn')
    assert.equal(await page.locator('[data-art="1"]').count(), 8)
    await shot('rotated')
    const board = JSON.parse(await save('save', 'families.ppcb'))
    await page.click('#exchange summary')
    const file = await save('to-kicad', 'families.kicad_pcb')
    assert.ok(file.includes('fp_line'))
    assert.ok(readRouting(board, file).parts.every((p) => graphics(p).turn === 1))
    await page.reload()
    await page.setInputFiles('#file', '../sim/tests/pcb/divider.ppcb')
    await page.waitForSelector('[data-track]')
    await click(65.08, 20)
    await shot('pad')
    assert.match(await page.textContent('#inspector'), /Площадка/)
    await click(85, 40)
    await shot('segment')
    assert.match(await page.textContent('#details'), /Сегмент 2/)
    await page.click('#measure')
    await click(20, 35)
    await click(60, 65)
    assert.match(await page.textContent('#route-info'), /Расстояние 50 мм/)
    await shot('ruler')
    await page.keyboard.press('Escape')
    await page.click('#draw-hole')
    await click(85, 40)
    await page.click('#check-copper')
    const finding = page.locator('#findings [data-level=error]').first()
    assert.match(await finding.textContent(), /Отверстие/)
    await page.selectOption('#severity', 'pending')
    assert.ok(await finding.isHidden())
    await page.selectOption('#severity', 'error')
    await finding.click()
    await page.waitForSelector('[data-problem]')
    await shot('drc')
    await page.click('#undo')
    assert.match(await page.textContent('#totals'), /нарушений 0 · осталось соединений 0/)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'families, rotation, inspection, measurement, DRC OK')
  } finally {
    await browser.close()
  }
}
