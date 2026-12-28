import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  const errors = []
  let page
  async function fresh() {
    page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
    page.setDefaultTimeout(9000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', (d) => d.accept())
    await page.goto(process.env.SIM_URL)
    await page.waitForSelector('#projects[open]')
  }
  const click = (id) => page.click('#' + id)
  const screen = (text) =>
    page.waitForFunction(
      (text) => [...document.querySelectorAll('.tty-line')].some((l) => l.textContent.includes(text)),
      text,
    )
  const connect = async (a, b) => {
    await click('terminals')
    for (const pin of [a, b]) {
      await page.selectOption('#terminal', pin)
      await click('apply')
    }
  }
  const upload = async (data, name) => {
    await page.click('[data-id=ROM1]')
    await page.setInputFiles('#rom-file', { name, mimeType: 'application/octet-stream', buffer: data })
    await page.waitForFunction(
      (name) => document.querySelector('#properties select').selectedOptions[0].textContent.includes(name),
      name,
    )
  }
  try {
    await fresh()
    await click('create')
    await click('toggle')
    const box = await page.locator('#sheet').boundingBox()
    for (const [model, x, y] of [
      ['V', -460, -220],
      ['Z80', -280, -140],
      ['DEC', 0, -140],
      ['RAM', 380, 0],
      ['ROM', 380, -220],
      ['TTY', 80, 200],
      ['KEY', -300, 140],
    ]) {
      await page.click('[data-model=' + model + ']')
      await page.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2 + y)
    }
    await page.click('[data-id=DEC1]')
    await click('z-buses')
    assert.equal(await page.locator('.net-label').count(), 17)
    for (const pair of [
      ['V1.p', 'CPU1.vcc'],
      ['V1.n', 'CPU1.gnd'],
      ['KEY1.int', 'CPU1.int'],
      ['DEC1.y0', 'ROM1.cs'],
      ['DEC1.y1', 'RAM1.cs'],
    ])
      await connect(...pair)
    await upload(Buffer.from([0x3e, 0x58, 0xd3, 0x20, 0x76]), 'letter.bin')
    await click('power')
    await screen('X')
    await click('leave')
    const monitor = await readFile(process.env.Z80_MONITOR)
    await upload(monitor, 'own.bin')
    await click('power')
    await screen('POLDEN Z80')
    await page.fill('#z-break', '0038')
    await page.click('[data-id=KEY1]')
    await page.keyboard.type('+')
    await page.waitForSelector('#advance:enabled')
    assert.match(await page.textContent('#z-reg'), /^PC 0038/)
    await click('advance')
    await page.waitForFunction(() => document.querySelector('#z-reg').textContent.startsWith('PC 0039'))
    const cycles = async () => Number((await page.textContent('#z-reg')).match(/(\d+) т\./)[1])
    const at = await cycles()
    await click('z-tick')
    await page.waitForSelector('#advance:enabled')
    assert.equal(await cycles(), at + 1)
    await page.fill('#z-break', '')
    await click('play')
    await screen('> 01')
    assert.match(await page.textContent('#z-memory'), /8000  01 2B/)
    await page.selectOption('#z-filter', 'IN,OUT,INT')
    assert.match(await page.textContent('#z-trace'), /INT/)
    await click('leave')
    const got = page.waitForEvent('download')
    await click('download')
    const saved = await readFile(await (await got).path())
    const doc = JSON.parse(saved)
    assert.equal(doc.resources.length, 2)
    await page.close()
    await fresh()
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    await page.setInputFiles('#file', { name: 'computer.psim', mimeType: 'application/json', buffer: saved })
    await page.waitForSelector('[data-id=KEY1]')
    await click('power')
    await screen('POLDEN Z80')
    await page.click('[data-id=KEY1]')
    await page.keyboard.type('HELLO')
    await screen('> HELLO')
    await page.keyboard.press('Enter')
    await page.keyboard.type('+')
    await screen('> 01')
    await click('leave')
    await page.click('[data-id=DEC1]')
    const size = page.getByLabel('Y1 · байт')
    await size.fill('0')
    await size.press('Enter')
    await click('power')
    await page.waitForFunction(() => document.querySelector('#z-warning').textContent.includes('WR 8000'))
    assert.match(await page.textContent('#z-warning'), /PC 0004/)
    await click('leave')
    await page.click('[data-id=DEC1]')
    await size.fill('32768')
    await size.press('Enter')
    await click('power')
    await screen('POLDEN Z80')
    await page.click('[data-id=KEY1]')
    await page.keyboard.type('+')
    await screen('> 01')
    assert.equal(await page.textContent('#z-warning'), '')
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'Z80 from blank, two BINs, INT, breakpoint, instruction, tick, memory, offline, decoder fault OK',
    )
  } catch (e) {
    console.error(await page.textContent('#status'), await page.textContent('#z-reg'), errors)
    if (process.env.SIM_SCREEN) await page.screenshot({ path: process.env.SIM_SCREEN + '-error.png' })
    throw e
  } finally {
    await browser.close()
  }
}
