import { chromium, firefox } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { inspectCopper } from '../dist/copper.js'
const original = await readFile('tests/pcb/divider.ppcb')
const input = JSON.parse(original)
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage()
    const errors = []
    page.setDefaultTimeout(7500)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(process.env.SIM_URL)
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.goto(new URL('/pcb.html', process.env.SIM_URL).href)
    await page.setInputFiles('#file', {
      name: 'divider.ppcb',
      mimeType: 'application/json',
      buffer: original,
    })
    await page.click('#exchange summary')
    async function save(button) {
      const download = page.waitForEvent('download')
      await page.click(button)
      return readFile(await (await download).path())
    }
    const bytes = await save('#to-kicad')
    if (process.env.KICAD_OUT) await writeFile(process.env.KICAD_OUT, bytes)
    const incoming = process.env.KICAD_BOARD
      ? await readFile(process.env.KICAD_BOARD)
      : Buffer.from(bytes.toString().replaceAll('85 60', '88 60'))
    const send = (buffer) =>
      page.setInputFiles('#from-kicad', {
        name: 'layout.kicad_pcb',
        mimeType: 'application/octet-stream',
        buffer,
      })
    await send(Buffer.from(bytes.toString().replace('(pad "2"', '(pad "3"')))
    await page.locator('#exchange-error').filter({ hasText: 'площадку' }).waitFor()
    assert.deepEqual(JSON.parse(await save('#save')), input)
    for (const accept of [false, true]) {
      const dialog = page.waitForEvent('dialog')
      const sent = send(incoming)
      const confirm = await dialog
      assert.equal(confirm.type(), 'confirm')
      if (accept) await confirm.accept()
      else await confirm.dismiss()
      await sent
      const board = JSON.parse(await save('#save'))
      if (!accept) assert.deepEqual(board, input)
      else {
        assert.deepEqual(
          board.parts.map((p) => p.pins),
          input.parts.map((p) => p.pins),
        )
        assert.deepEqual(board.mechanics, input.mechanics)
        assert.equal(board.tracks.length, 3)
        assert.deepEqual(inspectCopper(board), { pending: [], errors: [] })
        assert.ok(board.tracks.some((t) => t.bends.some((p) => p.x === 88 && p.y === 60)))
      }
    }
    assert.deepEqual(errors, [])
    console.log(type.name(), 'offline export, wrong pad refused, cancel, confirmed layout, unchanged nets')
  } finally {
    await browser.close()
  }
}
