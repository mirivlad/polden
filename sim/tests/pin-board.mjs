import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const monitor = await readFile(process.env.Z80_MONITOR)
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  let page
  const errors = []
  async function fresh() {
    page = await browser.newPage({ viewport: { width: 2048, height: 1170 } })
    page.setDefaultTimeout(9000)
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('dialog', (d) => d.accept())
    await page.goto(process.env.SIM_URL)
    await page.waitForSelector('#projects[open]')
  }
  const click = (id) => page.click('#' + id)
  const select = (id) => page.click('[data-id=' + id + ']')
  const shot = async (suffix) => {
    if (process.env.CHIP_SCREEN) await page.screenshot({ path: process.env.CHIP_SCREEN + suffix + '.png' })
  }
  const interrupt = async () => {
    await page.fill('#z-break', '0038')
    await select('ZIO1')
    await page.keyboard.type('+')
    await page.waitForFunction(() => document.querySelector('#z-reg').textContent.startsWith('PC 0038'))
    await click('advance')
    await page.waitForFunction(() => document.querySelector('#z-reg').textContent.startsWith('PC 0039'))
    await page.fill('#z-break', '')
    await click('play')
    await page.waitForFunction(() => document.querySelector('#z-memory').textContent.includes('8000  01 2B'))
    await page.selectOption('#z-filter', 'IN,OUT,INT')
    assert.match(await page.textContent('#z-trace'), /INT/)
    await page.waitForFunction(() => document.querySelector('#sheet').textContent.includes('> 01'))
    // The operator may type at any HALT cycle. Compare the bus sequence without absolute ticks.
    return (await page.textContent('#z-trace')).replace(/  [0-9]+$/gm, '')
  }
  const labels = async (id, pins) => {
    await select(id)
    await click('edit-pins')
    for (const [role, name] of Object.entries(pins))
      await page.fill('#pin-labels input[name=' + role + ']', name)
    await click('pin-labels button[type=submit]')
    await page.waitForSelector('#pin-labels', { state: 'hidden' })
  }
  const power = async (text) => {
    await click('power')
    await page.waitForFunction(
      (text) => [...document.querySelectorAll('.tty-line')].some((l) => l.textContent.includes(text)),
      text,
    )
  }
  const upload = async (bytes, name) => {
    await select('ROM1')
    await page.setInputFiles('#rom-file', { name, mimeType: 'application/octet-stream', buffer: bytes })
    await page.waitForFunction(
      (n) => document.querySelector('#properties select')?.selectedOptions[0]?.textContent.includes(n),
      name,
    )
  }
  const save = async () => {
    const wait = page.waitForEvent('download')
    await click('download')
    return readFile(await (await wait).path())
  }
  const erc = async () => {
    await click('erc')
    return page.textContent('#issues')
  }
  try {
    await fresh()
    await click('create')
    await click('toggle')
    const box = await page.locator('#sheet').boundingBox()
    const place = (x, y) => page.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2 + y)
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
    assert.match(await erc(), /питания/)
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
    await upload(Buffer.from([0x3e, 0x58, 0xd3, 0x20, 0x76]), 'letter.bin')
    assert.doesNotMatch(await erc(), /Ошибка/)
    await power('X')
    await click('leave')
    await upload(monitor, 'own.bin')
    await labels('DD1', { g2a: 'GND' })
    assert.match(await erc(), /вне \/MREQ/)
    await click('undo')
    await labels('RAM1', { cs: 'ROM_CS' })
    assert.match(await erc(), /конфликт/)
    await click('undo')
    await labels('ROM1', { oe: 'WR' })
    assert.match(await erc(), /OE/)
    await click('undo')
    await select('ZGEN1')
    const frequency = page.getByLabel('Частота', { exact: false }).first()
    await frequency.fill('8000000')
    await frequency.press('Enter')
    assert.match(await erc(), /-94\.5 нс/)
    await click('undo')
    assert.doesNotMatch(await erc(), /Ошибка/)
    await power('POLDEN Z80')
    assert.match(await page.textContent('#z-map'), /468\.0 нс/)
    const trace = await interrupt()
    await click('leave')
    await select('DD1')
    await page.getByText('Паспорт и выводы…', { exact: true }).click()
    await click('part-compare')
    await page.fill('#part-query', 'AT27')
    assert(await page.isDisabled('#part-replace'))
    await page.fill('#part-query', 'kr1533id7')
    assert.match(await page.textContent('#part-note'), /Номера, роли/)
    await click('part-replace')
    assert.doesNotMatch(await erc(), /Ошибка/)
    await power('POLDEN Z80')
    assert.match(await page.textContent('#z-map'), /483\.0 нс/)
    assert.equal(await interrupt(), trace)
    await click('leave')
    await click('part-open')
    await page.fill('#part-query', 'HCT138')
    await click('part-place')
    await place(220, 360)
    await labels('DD1', { y1: 'UPPER' })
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
    assert.doesNotMatch(await erc(), /Ошибка/)
    await power('POLDEN Z80')
    assert.match(await page.textContent('#z-map'), /RAM1 ← DD2.Y0/)
    assert.equal(await interrupt(), trace)
    await click('leave')
    const saved = await save()
    assert.equal(JSON.parse(saved).components.find((c) => c.id === 'DD1').part.marking, 'КР1533ИД7')
    assert.equal(JSON.parse(saved).schemaVersion, 8)
    await page.close()
    await fresh()
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    await page.setInputFiles('#file', { name: 'computer.psim', mimeType: 'application/json', buffer: saved })
    await page.waitForSelector('[data-id=DD1]')
    assert.deepEqual(await save(), saved)
    await power('POLDEN Z80')
    assert.match(await page.textContent('#z-map'), /483\.0 нс/)
    assert.equal(await interrupt(), trace)
    await select('ZIO1')
    await page.keyboard.type('HELLO')
    await page.waitForFunction(() => document.querySelector('#sheet').textContent.includes('> HELLO'))
    await click('leave')
    await click('choose')
    await page.click('[data-example="z80-chips.psim"]')
    await page.waitForFunction(() => document.querySelector('#title').value.includes('Z84C'))
    await page.setViewportSize({ width: 1720, height: 1040 })
    await power('POLDEN Z80')
    await select('ZIO1')
    await page.keyboard.type('+')
    await page.waitForFunction(() => document.querySelector('#sheet').textContent.includes('> 01'))
    await shot('running')
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'Z84C0008PEG, SN74HCT138N and КР1533ИД7, EEPROM and SRAM from scratch, ERC faults, two user BINs, PC/step/IRQ, RAM, console, offline and example OK',
    )
  } catch (e) {
    await shot('error')
    console.error(
      await page.textContent('#status'),
      (await page.textContent('#issues')).slice(0, 480),
      errors,
    )
    throw e
  } finally {
    await browser.close()
  }
}
