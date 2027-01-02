import { mouse } from './mouse.mjs'
import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.on('dialog',async dialog=>{
      if(dialog.type()==='confirm'&&dialog.message().includes('свободном режиме'))await dialog.accept()
      else await dialog.dismiss()
    })
    await page.goto(process.env.PCB_URL)
    const source = '../sim/tests/pcb/divider.ppcb'
    const original = JSON.parse(await readFile(source))
    await page.setInputFiles('#file', source)
    await page.waitForSelector('[data-ref="R1"]')
    await page.selectOption('#angle','free')
    const { screen, shot, drag } = mouse(page, type)
    const assertCoord = async (x, y) =>
      assert.deepEqual([Number(await page.inputValue('#x')), Number(await page.inputValue('#y'))], [x, y])
    await page.mouse.click(...(await screen(60, 20)))
    await assertCoord(60, 20)
    await shot('selection')
    await drag([60, 20], [64, 24])
    await assertCoord(64, 24)
    await page.keyboard.press('Control+z')
    await assertCoord(60, 20)
    assert.ok(await page.isDisabled('#undo'))
    await page.keyboard.press('Control+y')
    await assertCoord(64, 24)
    await page.selectOption('#step', '5')
    await page.keyboard.down('Alt')
    await drag([64, 24], [67.35, 27.35])
    await page.keyboard.up('Alt')
    const free = Number(await page.inputValue('#x'))
    assert.ok(free > 67 && free < 68)
    await page.click('#undo')
    await assertCoord(64, 24)
    await page.selectOption('#step', '1')
    const anchor = await screen(64, 24)
    await page.mouse.move(...anchor)
    await page.mouse.wheel(0, -400)
    await page.waitForFunction(() => document.querySelector('#zoom').textContent !== '100%')
    const after = await screen(64, 24)
    assert.ok(Math.hypot(anchor[0] - after[0], anchor[1] - after[1]) < 2)
    await drag([64, 24], [69, 26])
    await assertCoord(69, 26)
    await drag([50, 28], [55, 30], 'middle')
    await page.click('#fit')
    await drag([46, 8], [82, 66])
    assert.equal(await page.locator('[data-selected="true"]').count(), 2)
    await shot('group')
    await drag([69, 26], [63, 23])
    await assertCoord(63, 23)
    await page.click('#undo')
    await assertCoord(69, 26)
    await page.click('#redo')
    await assertCoord(63, 23)
    await page.keyboard.down('Shift')
    await page.mouse.click(...(await screen(59, 57)))
    await page.keyboard.up('Shift')
    assert.equal(await page.locator('[data-selected="true"]').count(), 1)
    await page.mouse.move(...(await screen(63, 23)))
    await page.keyboard.press('r')
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+Shift+z')
    await shot('placement')
    await page.mouse.click(...(await screen(63, 23)), { button: 'right' })
    await page.click('#context [data-action=turn]')
    const event = page.waitForEvent('download')
    await page.click('#save')
    const file = await (await event).path()
    const b = JSON.parse(await readFile(file))
    assert.deepEqual(
      b.parts.map((p) => [p.x, p.y]),
      [
        [20, 40],
        [63, 23],
        [59, 57],
      ],
    )
    assert.deepEqual(
      b.parts.map((p) => p.pins),
      original.parts.map((p) => p.pins),
    )
    assert.deepEqual(b.tracks, original.tracks)
    assert.equal(b.parts[1].layout[0].x, -original.parts[1].layout[0].x)
    await page.reload()
    await page.setInputFiles('#file', file)
    await page.waitForSelector('[data-ref="R2"]')
    await page.selectOption('#ref', 'R2')
    await assertCoord(59, 57)
    const again = page.waitForEvent('download')
    await page.click('#save')
    assert.deepEqual(JSON.parse(await readFile(await (await again).path())), b)
    await page.fill('#x', '59.25')
    await page.press('#x', 'Tab')
    await assertCoord(59.25, 57)
    await page.click('#undo')
    await assertCoord(59, 57)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'mouse, group, rotation, links OK')
  } finally {
    await browser.close()
  }
}
