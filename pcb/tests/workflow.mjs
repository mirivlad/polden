import { chromium, firefox } from 'playwright'
import { readFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { mouse } from './mouse.mjs'
import { inspectCopper, resolveTracks } from '../dist/copper.js'
const dir = process.env.PCB_SHOTS || (await mkdtemp(tmpdir() + '/pcb-flow-'))
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const path = dir + '/' + type.name() + '-indicator'
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: process.env.PCB_VIDEO ? { dir, size: { width: 1440, height: 900 } } : undefined,
    })
    const page = await context.newPage()
    const errors = []
    page.setDefaultTimeout(9000)
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    await page.goto(process.env.PCB_URL)
    const { screen, drag, shot } = mouse(page, type)
    const click = async (x, y) => page.mouse.click(...(await screen(x, y)))
    const save = async (id = 'save', suffix = '.ppcb') => {
      const download = page.waitForEvent('download')
      await page.click('#' + id)
      const result = await download
      await result.saveAs(path + suffix)
      return readFile(path + suffix, 'utf8')
    }
    await page.click('#new')
    await page.fill('#project-name', 'Индикатор • VD1')
    await page.fill('#project-width', '120')
    await page.fill('#project-height', '80')
    await page.click('#project-apply')
    await shot('empty')
    await page.click('#draw-outline')
    for (const p of [
      [0, 0],
      [112, 0],
      [120, 8],
      [120, 80],
      [0, 80],
    ])
      await click(...p)
    await page.click('#finish')
    await page.click('#draw-hole')
    await click(7, 7)
    const parts = [
      ['PinHeader_1x02_P2.54mm_Vertical', '5 В', [20, 25]],
      ['R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', '330 Ω', [50, 23]],
      ['D_DO-41_SOD81_P10.16mm_Horizontal', '1N4007', [85, 27]],
      ['LED_D5.0mm', 'Красный', [100, 54]],
    ]
    for (const [i, [name, value, pos]] of parts.entries()) {
      await page.click('#add-part')
      await page.fill('#search', name)
      await page.selectOption('#parts', name)
      await page.fill('#marking', value)
      await page.click('#part-apply')
      await drag([15 + 25 * i, 15], pos)
    }
    await page.click('#turn')
    await drag([40, 14], [94, 32])
    await page.selectOption('#alignment', 'center-y')
    await page.click('#align')
    await shot('aligned')
    for (const [name, ...pins] of [
      ['GND', 'J1.1', 'R1.1'],
      ['LIMIT', 'R1.2', 'D1.1'],
      ['LED', 'D1.2', 'LED1.1'],
      ['VIN', 'LED1.2', 'J1.2'],
    ]) {
      await page.click('#new-net')
      await page.fill('#net-names', name)
      for (const pin of pins) await page.check('#members [value="' + pin.replace('.', '.pin') + '"]')
      await page.click('#net-apply')
    }
    await page.selectOption('#step', '0.5')
    await page.selectOption('#layer', 'F.Cu')
    const pad = async (id) => page.click('[data-pad="' + id + '"]')
    const wire = async (mode, a, b, ...pts) => {
      await page.selectOption('#angle', mode)
      await page.hover('[data-pad="' + a + '"]')
      await page.keyboard.press('x')
      await page.waitForSelector('[data-pad="' + b + '"].target')
      for (const p of pts) await click(...p)
      await pad(b)
      assert.equal(await page.getAttribute('#trace', 'aria-pressed'), 'false')
    }
    await wire('45', 'J1.1', 'R1.1')
    await wire('90', 'R1.2', 'D1.1', [55, 16], [80, 16])
    await wire('free', 'D1.2', 'LED1.1', [106, 35])
    await page.selectOption('#layer', 'B.Cu')
    await wire('90', 'LED1.2', 'J1.2', [100, 68], [20, 68])
    await page.click('#check-copper')
    const clean = async () =>
      assert.match(await page.textContent('#totals'), /нарушений 0 · осталось соединений 0/)
    await clean()
    await shot('complete')
    await click(68, 16)
    await drag([67.5, 16], [67.5, 13])
    await page.click('#pointer')
    await page.selectOption('#angle', '45')
    await drag([50, 25], [52, 27])
    await page.selectOption('#ref', 'D1')
    await page.click('#turn')
    await clean()
    await drag([12, 18], [61, 35])
    await drag([52, 27], [54, 29])
    await page.click('#undo')
    await page.click('#redo')
    const b = JSON.parse(await save())
    assert.equal(b.format, 'polden.pcb/4')
    assert.deepEqual(
      b.parts.map((p) => [p.x, p.y]),
      [
        [22, 27],
        [54, 29],
        [85, 25],
        [100, 54],
      ],
    )
    assert.equal(b.parts[2].layout[0].x, 0)
    assert.ok(b.tracks[1].bends.some((p) => p.y === 13))
    // Pad 1 is the cathode on both diode footprints. Follow the path from VIN to GND.
    const padNets = (ref) => {
      const part = b.parts.find((p) => p.ref === ref)
      return ['2', '1'].map((pad) => b.nets[part.pins.find((pin) => pin.pad === pad).net - 1].names[0])
    }
    assert.deepEqual(padNets('J1'), ['VIN', 'GND'])
    assert.deepEqual(padNets('LED1'), ['VIN', 'LED'])
    assert.deepEqual(padNets('D1'), ['LED', 'LIMIT'])
    assert.deepEqual(padNets('R1'), ['LIMIT', 'GND'])
    assert.equal(b.tracks.length, 4)
    assert.deepEqual(inspectCopper(b), { pending: [], errors: [] })
    await page.click('#draw-hole')
    await click(70, 13)
    await page.click('#check-copper')
    await page.locator('#findings [data-level=error]').first().click()
    await page.waitForSelector('[data-problem]')
    await shot('intentional')
    await page.click('#undo')
    await clean()
    await page.click('#fit')
    await page.click('#measure')
    await click(22, 27)
    await click(54, 29)
    assert.match(await page.textContent('#route-info'), /32\.062/)
    await page.keyboard.press('Escape')
    await page.selectOption('#net', { label: 'LIMIT' })
    await shot('net')
    await page.click('#clear-net')
    await shot('finished')
    assert.deepEqual(JSON.parse(await save()), b)
    await page.close()
    if (page.video()) await page.video().saveAs(path + '-design.webm')
    const next = await context.newPage()
    next.setDefaultTimeout(8000)
    next.on('pageerror', (e) => errors.push(e.message))
    await next.goto(process.env.PCB_URL)
    await next.setInputFiles('#file', path + '.ppcb')
    await next.waitForSelector('[data-track="3"]')
    const original = next.waitForEvent('download')
    await next.click('#save')
    assert.deepEqual(JSON.parse(await readFile(await (await original).path())), b)
    await next.click('#exchange summary')
    const exported = next.waitForEvent('download')
    await next.click('#to-kicad')
    await (await exported).saveAs(path + '.kicad_pcb')
    if (process.env.PCB_KICAD) {
      const { execFileSync } = await import('node:child_process')
      execFileSync('bash', [process.env.PCB_KICAD, path + '.kicad_pcb'], { stdio: 'inherit' })
    }
    const accepted = next.waitForEvent('dialog').then(async (d) => {
      assert.equal(d.type(), 'confirm')
      await d.accept()
    })
    await next.setInputFiles('#from-kicad', path + (process.env.PCB_KICAD ? '.returned' : '') + '.kicad_pcb')
    await accepted
    const returned = next.waitForEvent('download')
    await next.click('#save')
    const again = JSON.parse(await readFile(await (await returned).path()))
    assert.deepEqual(again.parts, b.parts)
    assert.deepEqual(again.nets, b.nets)
    assert.deepEqual(inspectCopper(again), { pending: [], errors: [] })
    const segments = (board) =>
      resolveTracks(board)
        .tracks.flatMap((t) =>
          t.points.slice(1).map((p, i) => {
            const coords = [p, t.points[i]].map((q) => [+q.x.toFixed(5), +q.y.toFixed(5)]).sort()
            return JSON.stringify([t.net, t.layer, t.width, coords])
          }),
        )
        .sort()
    assert.deepEqual(segments(b), segments(again))
    assert.deepEqual(errors, [])
    await context.close()
    if (next.video()) await next.video().saveAs(path + '-exchange.webm')
    console.log(type.name(), 'indicator', segments(again).length, 'segments OK')
  } finally {
    await browser.close()
  }
}
