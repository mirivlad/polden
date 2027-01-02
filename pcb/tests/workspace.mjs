import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import { mouse } from './mouse.mjs'
import { readFile } from 'node:fs/promises'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    page.setDefaultTimeout(7500)
    const { screen, shot } = mouse(page, type),
      errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const src = '../sim/tests/pcb/divider.ppcb'
    const open = async () => {
      await page.setInputFiles('#file', src)
      await page.waitForSelector('[data-track]')
    }
    await page.goto(process.env.PCB_URL)
    await open()
    const key = (k) => page.keyboard.press(k)
    const view = async (id) => {
      await page.getByText('Вид', { exact: true }).click()
      await page.click('#' + id)
    }
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') await view('theme')
      for (const [width, height] of [
        [1366, 768],
        [1920, 1080],
        [2560, 1440],
      ]) {
        await page.setViewportSize({ width, height })
        await page.click('#fit')
        await shot(theme + '-' + width)
        assert.ok(
          await page.evaluate(
            () =>
              document.body.scrollWidth <= innerWidth &&
              ['left', 'right', 'routebar'].every((id) => {
                const el = document.getElementById(id)
                return el.scrollWidth <= el.clientWidth + 1
              }),
          ),
        )
      }
    }
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.selectOption('#step', '0.5')
    await page.selectOption('#units', 'mil')
    await page.selectOption('#angle', '90')
    await page.uncheck('#airwires')
    const box = async () => (await page.locator('#left').boundingBox()).width
    const w = await box()
    const h = await page.locator('[data-side=left]').boundingBox()
    await page.mouse.move(h.x + 3, h.y + 35)
    await page.mouse.down()
    await page.mouse.move(h.x + 43, h.y + 35, { steps: 10 })
    await page.mouse.up()
    assert.equal(await box(), w + 40)
    await view('toggle-right')
    const dl = page.waitForEvent('download')
    await page.click('#save')
    assert.deepEqual(JSON.parse(await readFile(await (await dl).path())), JSON.parse(await readFile(src)))
    await page.reload()
    await open()
    assert.ok(await page.locator('body.dark').count())
    assert.equal(await box(), w + 40)
    assert.ok(await page.isHidden('#right'))
    await view('toggle-right')
    assert.equal(await page.inputValue('#angle'), '90')
    assert.equal(await page.inputValue('#units'), 'mil')
    assert.equal(await page.inputValue('#step'), '0.5')
    assert.ok(!(await page.isChecked('#airwires')))
    await page.fill('#find-part', '')
    await page.keyboard.type('xrag')
    assert.equal(await page.inputValue('#angle'), '90')
    assert.equal(await page.getAttribute('#trace', 'aria-pressed'), 'false')
    await page.click('#fit')
    await page.mouse.move(...(await screen(65.08, 20)))
    await key('x')
    await page.waitForSelector('#board.routing .target')
    await key('Escape')
    await page.mouse.move(...(await screen(60, 20)))
    await key('m')
    assert.match(await page.textContent('#route-info'), /G/)
    await key('g')
    await page.mouse.move(...(await screen(62, 23)))
    await key('Escape')
    assert.equal(await page.inputValue('#x'), '60')
    await key('g')
    await page.mouse.click(...(await screen(62, 23)))
    assert.equal(await page.inputValue('#x'), '62')
    await key('Control+z')
    assert.equal(await page.inputValue('#x'), '60')
    await key('Control+y')
    assert.equal(await page.inputValue('#x'), '62')
    await key('Control+z')
    await key('Control+Shift+z')
    assert.equal(await page.inputValue('#x'), '62')
    await page.getByText('Черновик сохранён', { exact: true }).waitFor()
    assert.match(await page.textContent('#save-state'), /изменён/)
    await page.getByText('Справка', { exact: true }).click()
    await page.click('#keys')
    const input = page.locator('#bindings input').first()
    await input.press('r')
    assert.match(await page.textContent('#keymap [role=alert]'), /назначено/)
    await input.press('q')
    await page.click('#keymap [data-close]')
    await key('q')
    assert.equal(await page.getAttribute('#trace', 'aria-pressed'), 'true')
    await key('Escape')
    assert.deepEqual(errors, [])
    console.log(type.name(), 'workspace OK')
  } finally {
    await browser.close()
  }
}
