import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { mouse } from './mouse.mjs'
import { inspectCopper } from '../dist/copper.js'

const divider = JSON.parse(await readFile('../sim/tests/pcb/divider.ppcb'))
const empty = { ...divider, tracks: [] }
const failures = []
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  async function check(name, board, run) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(8000)
    const { screen, shot, drag } = mouse(page, type)
    const click = async (x, y, button = 'left') => page.mouse.click(...(await screen(x, y)), { button })
    const save = async () => {
      const file = page.waitForEvent('download')
      await page.click('#save')
      return JSON.parse(await readFile(await (await file).path()))
    }
    const clean = async () => {
      assert.ok(await page.isDisabled('#undo'))
      assert.ok(await page.isDisabled('#redo'))
      assert.match(await page.textContent('#save-state'), /без изменений/)
      assert.equal(await page.textContent('#draft-state'), 'Черновики')
    }
    try {
      await page.goto(process.env.PCB_URL)
      await page.setInputFiles('#file', {
        name: 'divider.ppcb',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(board)),
      })
      await page.waitForSelector('[data-pad="R1.2"]')
      await run({ page, click, shot, drag, save, clean, screen })
      assert.deepEqual(errors, [])
      console.log(type.name(), name, 'OK')
    } catch (e) {
      failures.push([type.name(), name, e.message.slice(0, 210)])
      console.error(type.name(), name, e.stack.slice(0, 400))
    } finally {
      await page.close()
    }
  }
  try {
    await check('move', empty, async ({ page, drag, save, clean, shot }) => {
      await drag([60, 20], [65, 60])
      await shot('rejected-placement')
      await clean()
      assert.deepEqual(await save(), empty)
    })
    await check('route', empty, async ({ page, click, save, clean, shot }) => {
      await page.selectOption('#angle', '90')
      await page.click('#trace')
      await click(65.08, 20)
      await click(6, 20)
      await click(6, 6)
      await page.hover('[data-pad="R2.1"]')
      await page.waitForSelector('path[stroke="#ff5262"]')
      await click(70.08, 60)
      await shot('rejected-route')
      await clean()
      assert.equal(await page.getAttribute('#trace', 'aria-pressed'), 'true')
      await page.keyboard.press('Escape')
      assert.deepEqual(await save(), empty)
    })
    await check('style', divider, async ({ page, save, shot }) => {
      await page.fill('#trace-width', '0.6')
      await page.selectOption('#layer', 'F.Cu')
      await page.click('#copper summary')
      await page.selectOption('#tracks', '2')
      await shot('style')
      await page.click('#track-style')
      assert.deepEqual(await save(), divider)
      assert.equal(await page.inputValue('#track-layer'), 'B.Cu')
      assert.equal(await page.inputValue('#track-width'), '0.4')
    })
    await check('pad', divider, async ({ page, click, save, shot }) => {
      await click(65.08, 20)
      await page.selectOption('#net', '2')
      await shot('selected-pad')
      assert.match(await page.textContent('#details'), /Сеть #3/)
      assert.deepEqual(await save(), divider)
    })
    for (const version of [1, 2, 3]) {
      const legacy = { ...empty, format: 'polden.pcb/' + version }
      if (version < 3) {
        delete legacy.tracks
        delete legacy.rules
      }
      if (version === 1) delete legacy.mechanics
      await check('legacy ' + version, legacy, async ({ page, clean, drag, save, click, screen }) => {
        await page.selectOption('#angle', '90')
        await drag([60, 20], [5, 20])
        await clean()
        await page.mouse.move(...(await screen(60, 20)))
        await page.keyboard.press('m')
        await click(65, 60)
        await clean()
        if (version > 1) {
          await page.mouse.move(...(await screen(60, 20)))
          await page.keyboard.press('g')
          await click(11, 6)
          await clean()
        }
        await page.selectOption('#ref', 'R1')
        await page.fill('#x', '5')
        await page.press('#x', 'Tab')
        assert.equal(await page.inputValue('#x'), '60')
        await clean()
        assert.deepEqual(await save(), legacy)
        await drag([60, 20], [50, 30])
        const good = await save()
        assert.equal(good.parts[1].x, 50)
        assert.equal(good.format, legacy.format)
        await page.click('#undo')
        assert.deepEqual(await save(), legacy)
        assert.equal(await page.isDisabled('#redo'), false)
        await drag([60, 20], [65, 60])
        assert.equal(await page.isDisabled('#redo'), false)
        await page.click('#redo')
        assert.deepEqual(await save(), good)
      })
    }
    for (const action of ['move', 'route']) {
      await check('free ' + action, empty, async ({ page, click, drag, save, clean }) => {
        await page.selectOption('#angle', 'free')
        if (action === 'route') {
          await page.click('#trace')
          await page.click('[data-pad="R1.2"]')
          await page.waitForSelector('[data-pad="R2.1"].target')
          await click(6, 20)
          await click(6, 6)
        }
        for (const allow of [false, true]) {
          if (action === 'route') {
            await page.hover('[data-pad="R2.1"].target')
            await page.waitForSelector('path[stroke="#ff5262"]')
          }
          const dialog = page.waitForEvent('dialog').then(async (d) => {
            assert.equal(d.type(), 'confirm')
            assert.match(d.message(), /свободном режиме/)
            if (allow) await d.accept()
            else await d.dismiss()
          })
          if (action === 'move') await drag([60, 20], [65, 60])
          else await page.click('[data-pad="R2.1"].target')
          await dialog
          if (!allow) {
            await clean()
            assert.match(await page.textContent('#route-info'), /пересечение/)
          }
        }
        const changed = await save()
        assert.ok(inspectCopper(changed).errors.length >= 2)
        assert.equal(changed.tracks.length, action === 'route' ? 1 : 0)
        await page.click('#undo')
        assert.deepEqual(await save(), empty)
        await page.click('#redo')
        assert.deepEqual(await save(), changed)
      })
    }
    const stacked = structuredClone(empty)
    stacked.parts[1].x = 65
    await check('alignment conflict', stacked, async ({ page, drag, clean, save }) => {
      await drag([42, 10], [80, 67])
      await page.selectOption('#alignment', 'center-y')
      await page.click('#align')
      await clean()
      assert.match(await page.textContent('#route-info'), /пересечение/)
      assert.deepEqual(await save(), stacked)
    })
    const crossing = structuredClone(divider)
    crossing.tracks[1].bends = [
      { x: 90, y: 20 },
      { x: 90, y: 75 },
      { x: 30, y: 75 },
      { x: 30, y: 55 },
      { x: 70.08, y: 55 },
    ]
    await check('layer collision', crossing, async ({ page, clean, save, shot }) => {
      assert.deepEqual(inspectCopper(crossing).errors, [])
      await page.click('#copper summary')
      await page.selectOption('#tracks', '1')
      await page.selectOption('#track-layer', 'B.Cu')
      await page.click('#track-style')
      await clean()
      assert.equal(await page.inputValue('#track-layer'), 'F.Cu')
      assert.match(await page.textContent('#route-info'), /пересечение/)
      await shot('rejected-layer')
      assert.deepEqual(await save(), crossing)
    })
    await check('segment collision', divider, async ({ page, click, drag, clean, save, shot }) => {
      await page.selectOption('#angle', '90')
      await click(85, 30)
      await drag([85, 40], [20, 40])
      await clean()
      assert.match(await page.textContent('#route-info'), /пересечение/)
      await shot('rejected-segment')
      await page.click('#reroute')
      await click(6, 6)
      await page.click('#commit-route')
      assert.equal(await page.getAttribute('#trace', 'aria-pressed'), 'true')
      await clean()
      await page.keyboard.press('Escape')
      await page.click('#retrace')
      await click(6, 6)
      await click(70.08, 60)
      await clean()
      await page.keyboard.press('Escape')
      assert.deepEqual(await save(), divider)
    })
    await check('track fields', divider, async ({ page, save, click, shot }) => {
      await page.fill('#trace-width', '0.6')
      await click(45, 70)
      await page.fill('#track-width', '0.5')
      await page.click('#track-style')
      const a = await save()
      assert.deepEqual(a.tracks[2], { ...divider.tracks[2], width: 0.5 })
      await page.selectOption('#track-layer', 'F.Cu')
      await page.click('#track-style')
      const b = await save()
      assert.deepEqual(b.tracks[2], { ...a.tracks[2], layer: 'F.Cu' })
      await page.selectOption('#tracks', '0')
      await page.fill('#track-width', '6')
      await page.click('#track-style')
      assert.match(await page.textContent('#route-info'), /пересечение/)
      assert.equal(await page.inputValue('#track-width'), '0.4')
      assert.deepEqual(await save(), b)
      await shot('rejected-width')
      await page.click('#undo')
      assert.deepEqual(await save(), a)
      await page.click('#redo')
      await click(85, 30, 'right')
      await page.keyboard.press('Escape')
      assert.equal(await page.inputValue('#tracks'), '1')
      await page.click('#retrace')
      await page.keyboard.press('Escape')
      assert.equal(await page.inputValue('#trace-width'), '0.6')
      assert.equal(await page.inputValue('#layer'), 'F.Cu')
      await page.click('#remove-track')
      assert.ok(await page.isHidden('#track-fields'))
      assert.equal((await save()).tracks.length, 2)
      await page.click('#undo')
      assert.deepEqual(await save(), b)
    })
    await check('inspector', divider, async ({ page, click, shot, drag, save, screen }) => {
      const visible = async (id) =>
        assert.ok(
          await page.locator(id).evaluate((node) => {
            const r = node.getBoundingClientRect(),
              panel = document.querySelector('#right').getBoundingClientRect()
            return r.width > 0 && r.top >= panel.top && r.bottom <= panel.bottom && r.right <= panel.right
          }),
          id,
        )
      await click(60, 20)
      await visible('#x')
      await visible('#locked')
      await shot('component')
      await click(65.08, 20)
      assert.ok(await page.isHidden('#properties'))
      await page.fill('#find-net', 'GND')
      await page.selectOption('#net', '2')
      await page.click('#clear-net')
      assert.match(await page.textContent('#details'), /Сеть #3/)
      await page.fill('#find-net', '')
      await click(85, 40)
      await visible('#track-width')
      await visible('#segment')
      await page.getByText('Вид', { exact: true }).click()
      await page.click('#toggle-right')
      assert.ok(await page.isHidden('#right'))
      await page.mouse.move(...(await screen(85, 30)))
      await page.keyboard.press('e')
      await visible('#segment')
      await click(6, 6)
      await visible('#holes input[name=diameter]')
      await shot('hole')
      await click(25, 50)
      await shot('board')
      assert.equal(await page.textContent('#inspector'), 'Плата')
      await drag([42, 10], [80, 67])
      await visible('#align')
      assert.ok(await page.isHidden('#properties'))
      await shot('multi')
      await page.selectOption('#ref', 'R2')
      await visible('#x')
      assert.equal(await page.inputValue('#x'), '65')
      await page.check('#locked')
      await drag([65, 60], [55, 55])
      assert.equal((await save()).parts[2].x, 65)
      await page.click('#undo')
      assert.deepEqual(await save(), divider)
    })
    const polygon = {
      ...divider,
      format: 'polden.pcb/4',
      outline: [
        { x: 0, y: 0 },
        { x: 95, y: 0 },
        { x: 115, y: 16 },
        { x: 115, y: 80 },
        { x: 0, y: 80 },
      ],
    }
    await check('vertex', polygon, async ({ page, click, shot, save }) => {
      await click(95, 0)
      await shot('vertex')
      await page.fill('#vertex-x', '98')
      await page.press('#vertex-x', 'Tab')
      assert.equal((await save()).outline[1].x, 98)
      await page.click('#undo')
      assert.deepEqual(await save(), polygon)
    })
  } finally {
    await browser.close()
  }
}
assert.deepEqual(failures, [])
