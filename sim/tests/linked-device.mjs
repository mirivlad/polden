import { chromium, firefox } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { contents, readDevice } from '../dist/platform/device.js'
import { inspectCopper } from '../dist/copper.js'
import { open } from '../dist/project.js'
import { transfer } from '../dist/pcb-transfer.js'

// LD A,'O' / OUT (20h),A / LD A,'K' / OUT (20h),A / HALT
const program = Buffer.from([0x3e, 79, 0xd3, 32, 0x3e, 75, 0xd3, 32, 0x76])
const { SIM_URL, ARCHIVE_DIR } = process.env
for (const type of [chromium, firefox]) {
  const browser = await type.launch(
    type === firefox ? { headless: false } : { args: ['--enable-unsafe-swiftshader'] },
  )
  const main = await browser.newPage({ viewport: { width: 2048, height: 1240 } })
  main.setDefaultTimeout(12000)
  const errors = []
  main.on('pageerror', (e) => errors.push(e.message))
  main.on('dialog', (d) => d.accept())
  const action = (text) => main.getByRole('button', { name: text, exact: true }).click()
  const doc = (name) => main.locator('#documents button').filter({ hasText: name }).click()
  const save = async () => {
    await main.click('#apply')
    await main.locator('#editor').waitFor({ state: 'hidden' })
  }
  const download = async () => {
    const wait = main.waitForEvent('download')
    await main.click('#save')
    const bytes = await readFile(await (await wait).path())
    return { bytes, archive: await readDevice(new Blob([bytes])) }
  }
  const editor = async () => {
    await main.waitForSelector('#apply:enabled', { timeout: 120000 })
    return main
      .locator('#editor iframe')
      .elementHandle()
      .then((e) => e.contentFrame())
  }
  let page
  const click = (id) => page.click('#' + id)
  const select = (id) => page.click('[data-id=' + id + ']')
  const labels = async (id, pins) => {
    await select(id)
    await click('edit-pins')
    for (const [role, name] of Object.entries(pins))
      await page.fill('#pin-labels input[name=' + role + ']', name)
    await click('pin-labels button[type=submit]')
    await page.waitForSelector('#pin-labels', { state: 'hidden' })
  }
  const run = async () => {
    await click('power')
    await page.locator('.tty-line').filter({ hasText: 'OK' }).first().waitFor()
    await click('leave')
  }
  try {
    if (process.env.PCB_PUBLIC_URL) {
      await main.goto(process.env.PCB_PUBLIC_URL)
      await main.click('nav details:first-child summary')
      await main.click('#offline')
      await main.waitForFunction(() => navigator.serviceWorker.controller)
    }
    await main.goto(SIM_URL)
    await main.click('#offline')
    await main.waitForFunction(() => navigator.serviceWorker.controller)
    await main.goto(new URL('/platform/device.html', process.env.PLATFORM_URL || SIM_URL).href)
    if (process.env.PLATFORM_URL) {
      await main.click('#prepare-offline')
      await main.waitForFunction(() => navigator.serviceWorker.controller)
    }
    await main.fill('#name', 'Плата Z80')
    await main.click('#create button')
    await main.fill('#author', 'Инженер')
    await main.click('#scheme')
    page = await editor()
    await page.fill('#title', 'Процессорный узел')
    await page.press('#title', 'Tab')
    await click('toggle')
    const box = await page.locator('#sheet').boundingBox()
    const place = (x, y) => main.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2 + y)
    for (const [mark, x, y] of [
      ['Z84C0008', -420, 0],
      ['HCT138', -420, 360],
      ['AT28C', 580, -220],
      ['AS6C', 580, 180],
    ]) {
      await click('part-open')
      await page.fill('#part-query', mark)
      await click('part-place')
      await place(x, y)
    }
    await click('lab summary')
    for (const [kind, x, y] of [
      ['ZGEN', -520, -340],
      ['V', -240, -340],
      ['ZIO', 80, 0],
    ]) {
      if (!(await page.locator('#lab[open]').count())) await click('lab summary')
      await page.click('[data-lab=' + kind + ']')
      await place(x, y)
    }
    await click('z-buses')
    await labels('V1', { p: 'VCC', n: 'GND' })
    const supply = { vcc: 'VCC', gnd: 'GND' }
    await labels('CPU1', { ...supply, wait: 'VCC', busreq: 'VCC', nmi: 'VCC' })
    await labels('DD1', {
      ...supply,
      a: 'A15',
      b: 'GND',
      c: 'GND',
      g1: 'VCC',
      g2a: 'MREQ',
      g2b: 'GND',
      y0: 'ROM_CS',
      y1: 'RAM_CS',
    })
    await labels('ROM1', { ...supply, cs: 'ROM_CS', we: 'VCC' })
    await labels('RAM1', { ...supply, cs: 'RAM_CS' })
    await select('ROM1')
    await page.setInputFiles('#rom-file', {
      name: 'check.bin',
      mimeType: 'application/octet-stream',
      buffer: program,
    })
    await page.waitForFunction(() =>
      document.querySelector('#properties select')?.selectedOptions[0]?.textContent.includes('check.bin'),
    )
    await run()
    await save()
    console.log(type.name(), 'Z80 OK')
    await action('Создать плату')
    page = await editor()
    await click('catalog summary')
    for (const [ref, n, w] of [
      ['CPU1', 40, 15.24],
      ['DD1', 16, 7.62],
      ['ROM1', 28, 15.24],
      ['RAM1', 28, 15.24],
    ]) {
      await page.selectOption('#ref', ref)
      await page.selectOption('#patterns', 'DIP-' + n + '_W' + w + 'mm')
      await click('place')
      assert.equal(await page.locator('tbody tr').count(), n)
    }
    await click('catalog summary')
    const edit = async (item, v) => {
      await item.fill(String(v))
      await item.press('Tab')
    }
    await page.selectOption('#ref', 'CPU1')
    await edit(page.locator('#x'), 19)
    await page.check('#locked')
    assert(await page.isDisabled('#x'))
    assert(await page.isDisabled('#turn'))
    await click('copper summary')
    await edit(page.locator('#clearance'), 0.25)
    await click('rules')
    await click('copper summary')
    for (const [a, b] of [
      ['DD1.2', 'DD1.3'],
      ['ROM1.27', 'ROM1.28'],
      ['CPU1.24', 'CPU1.25'],
    ]) {
      await click('trace')
      for (const pin of [a, b]) await page.click('[data-pad="' + pin + '"]')
    }
    await click('mechanics summary')
    for (const [x, y] of [
      [5, 5],
      [115, 5],
      [115, 75],
      [5, 75],
    ]) {
      await click('add-hole')
      const row = page.locator('#holes .sizes').last()
      await edit(row.locator('[name=x]'), x)
      await edit(row.locator('[name=y]'), y)
    }
    await click('add-port')
    await edit(page.locator('#connectors [name=y]'), 18)
    await click('check-copper')
    if (ARCHIVE_DIR) await main.screenshot({ path: ARCHIVE_DIR + '/board-' + type.name() + '.png' })
    await save()
    console.log(type.name(), 'PCB saved')
    await action('Создать модель в САПР')
    page = await editor()
    const volume = Number(await page.getAttribute('body', 'data-volume'))
    assert(Math.abs(volume - ((120 * 80 - 4 * Math.PI * 1.6 ** 2) * 1.6 + 12 * 16 * 10)) < 0.01)
    if (ARCHIVE_DIR) await main.screenshot({ path: ARCHIVE_DIR + '/model-' + type.name() + '.png' })
    await save()
    const first = (await download()).archive
    const [image, scheme, board, model] = first.revisions
    assert.deepEqual(Buffer.from(contents(image)), program)
    assert.deepEqual(scheme.sources, [image.id])
    assert.deepEqual(board.sources, [scheme.id])
    assert.deepEqual(model.sources, [board.id])
    const native = (r) => JSON.parse(new TextDecoder().decode(contents(r)))
    const original = native(board)
    const source = transfer(await open(contents(scheme).buffer))
    assert.equal(original.parts.length, 4)
    assert.equal(original.parts.flatMap((p) => p.layout).length, 112)
    assert.deepEqual(
      original.parts.map((p) => p.pins),
      source.parts.map((p) => p.pins),
    )
    assert.equal(original.tracks.length, 3)
    assert.equal(original.rules.clearance, 0.25)
    assert.equal(original.parts[0].locked, true)
    assert.equal(original.parts[0].x, 19)
    const check = inspectCopper(original)
    assert.deepEqual(check.errors, [])
    console.log(
      type.name(),
      'CAD volume',
      volume,
      'remaining',
      check.pending.reduce((sum, p) => sum + p.count, 0),
    )
    if (ARCHIVE_DIR) await writeFile(ARCHIVE_DIR + '/model-' + type.name() + '.fshape', contents(model))
    await main.context().setOffline(true)
    await doc('.psim')
    await action('Открыть в СИМ')
    page = await editor()
    await click('part-open')
    await page.fill('#part-query', 'HCT138')
    await click('part-place')
    const sheet = await page.locator('#sheet').boundingBox()
    await main.mouse.click(sheet.x + sheet.width / 2 + 220, sheet.y + sheet.height / 2 + 360)
    await labels('DD1', { y0: 'BOOT', y1: 'UPPER' })
    await labels('DD2', {
      ...supply,
      a: 'GND',
      b: 'GND',
      c: 'GND',
      g1: 'VCC',
      g2a: 'UPPER',
      g2b: 'GND',
      y0: 'RAM_CS',
    })
    await labels('ROM1', { cs: 'BOOT' })
    await run()
    await save()
    await action('Сравнить с Плата.ppcb')
    assert.match(await main.innerText('#differences'), /ROM_CS → BOOT/)
    assert.match(await main.innerText('#differences'), /Добавлена позиция DD2/)
    await action('Отмена')
    await action('Сравнить с Плата.ppcb')
    await action('Проверить в ПП')
    page = await editor()
    assert(await page.isChecked('#locked'))
    await save()
    // Restore the old board as a new revision, compare and reapply exactly once.
    await action('Восстановить')
    await main.locator('#history section').nth(2).waitFor()
    await doc('.psim')
    await action('Сравнить с Плата.ppcb')
    await action('Проверить в ПП')
    page = await editor()
    await page.selectOption('#ref', 'DD2')
    await click('catalog summary')
    await page.selectOption('#patterns', 'DIP-16_W7.62mm')
    await click('place')
    await save()
    await doc('.fshape')
    await main.locator('#history .conflict').filter({ hasText: 'проверьте корпус' }).waitFor()
    const { bytes, archive } = await download()
    if (ARCHIVE_DIR) await writeFile(ARCHIVE_DIR + '/linked-' + type.name() + '.polden', bytes)
    assert.equal(archive.revisions.length, 8)
    assert(archive.revisions.every((r) => r.author === 'Инженер'))
    const updated = archive.revisions.at(-1)
    assert.deepEqual(archive.revisions[5].parents, [board.id])
    assert.equal(archive.revisions[6].sha256, board.sha256)
    assert.deepEqual(updated.parents, [archive.revisions[6].id])
    assert.deepEqual(updated.sources, [archive.revisions[4].id])
    const result = native(updated)
    assert.equal(result.parts.length, 5)
    assert.equal(result.parts.filter((p) => p.ref === 'DD2').length, 1)
    assert.equal(result.parts[4].layout.length, 16)
    const placement = ({ pins, ...part }) => part
    assert.deepEqual(result.parts.slice(0, 4).map(placement), original.parts.map(placement))
    assert.deepEqual(
      result.parts.map((p) => p.pins),
      transfer(await open(contents(archive.revisions[4]).buffer)).parts.map((p) => p.pins),
    )
    assert.deepEqual(inspectCopper(result).errors, [])
    assert.deepEqual(result.tracks, original.tracks)
    assert.deepEqual(result.mechanics, original.mechanics)
    assert.deepEqual(result.rules, original.rules)
    assert(result.nets.some((n) => n.names.includes('BOOT')))
    await main.reload()
    const picker = main.waitForEvent('filechooser')
    await main.click('#open')
    await (await picker).setFiles({ name: 'saved.polden', mimeType: 'application/json', buffer: bytes })
    await doc('.psim')
    assert.equal(await main.getByText('Сравнить с Плата.ppcb').count(), 0)
    await main.fill('#author', 'Инженер')
    await action('Открыть в СИМ')
    page = await editor()
    await run()
    await save()
    await main.context().setOffline(false)
    assert.equal((await download()).archive.revisions.length, 8)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'linked archive, offline change and reopen OK')
  } catch (e) {
    console.error(main.url(), await main.locator('#status,#feedback').allTextContents(), errors)
    if (ARCHIVE_DIR) await main.screenshot({ path: ARCHIVE_DIR + '/error.png' })
    throw e
  } finally {
    await browser.close()
  }
}
