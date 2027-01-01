import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(process.env.PCB_URL)
    await page.click('#new')
    await page.fill('#project-name', 'Индикатор')
    await page.fill('#project-width', '120')
    await page.click('#project-apply')
    for (const [id, name] of [
      ['R1', 'R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16'],
      ['LED1', 'LED_D5.0mm'],
    ]) {
      await page.click('#add-part')
      await page.fill('#search', name)
      assert.equal(await page.inputValue('#reference'), id)
      await page.click('#part-apply')
      await page.waitForSelector('[data-ref=' + id + ']')
    }
    await page.click('#new-net')
    await page.fill('#net-names', 'OUT')
    for (const pin of ['R1.pin2', 'LED1.pin1']) await page.check('#members [value="' + pin + '"]')
    await page.click('#net-apply')
    await page.click('#edit-net')
    await page.fill('#net-names', 'Сигнал')
    await page.click('#net-apply')
    await page.click('#replace-part')
    await page.fill('#search', 'LED_D3.0mm')
    await page.click('#part-apply')
    await page.click('#edit-part')
    await page.fill('#marking', 'Красный')
    await page.click('#part-apply')
    const csv = async () => {
      const file = page.waitForEvent('download')
      await page.click('#bom')
      return readFile(await (await file).path(), 'utf8')
    }
    const parts = await csv()
    assert.match(parts, /"LED1";"Красный".*"LED_D3.0mm"/)
    await page.click('#undo')
    assert.doesNotMatch(await csv(), /Красный/)
    await page.click('#undo')
    assert.match(await csv(), /LED_D5.0mm/)
    await page.click('#redo')
    await page.click('#redo')
    assert.equal(await csv(), parts)
    await page.click('nav details:first-child summary')
    await page.click('#save-as')
    await page.fill('#project-name', 'Панель')
    const download = page.waitForEvent('download')
    await page.click('#project-apply')
    const file = await download
    assert.equal(file.suggestedFilename(), 'Панель.ppcb')
    const board = JSON.parse(await readFile(await file.path()))
    assert.equal(board.width, 120)
    assert.equal(board.parts[1].footprint, 'LED_D3.0mm')
    assert.equal(board.parts[1].marking, 'Красный')
    assert.equal(board.parts[1].pins[0].net, board.parts[0].pins[1].net)
    assert.deepEqual(board.nets.at(-1).names, ['Сигнал'])
    await page.reload()
    await page.setInputFiles('#file', await file.path())
    await page.waitForSelector('[data-ref=LED1]')
    page.once('dialog', (d) => d.accept())
    await page.click('#delete-part')
    assert.equal(await page.locator('[data-ref]').count(), 1)
    await page.click('#undo')
    assert.equal(await csv(), parts)
    await page.click('#redo')
    assert.equal(await page.locator('[data-ref]').count(), 1)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'lifecycle OK')
  } finally {
    await browser.close()
  }
}
