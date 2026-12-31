import { chromium, firefox } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { housingModel } from '../dist/mechanical.js'
import { checkBoard } from '../dist/board.js'
import { append, readDevice, contents } from '../dist/platform/device.js'

const { SIM_URL, BOARD_FILE, FIRMWARE_FILE, ARCHIVE_DIR } = process.env
const board = await readFile(BOARD_FILE || 'tests/pcb/divider.ppcb')
const circuit = await readFile(BOARD_FILE ? 'Examples/z80-chips.psim' : 'tests/v1/divider.psim')
const housing = Buffer.from(JSON.stringify(housingModel(checkBoard(JSON.parse(board)))))
const firmware = FIRMWARE_FILE ? await readFile(FIRMWARE_FILE) : Buffer.from([0, 1, 2, 127, 254, 255])
const input = (name, buffer) => ({ name, mimeType: 'application/octet-stream', buffer })
const inputs = [
  input('U1.psim', circuit),
  input('PCB1.ppcb', board),
  input('Case.fshape', housing),
  input('U2.bin', firmware),
]
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', (d) => d.accept())
    async function pick(locator, files) {
      const chooser = page.waitForEvent('filechooser')
      await locator.click()
      await (await chooser).setFiles(files)
    }
    async function download(locator) {
      const got = page.waitForEvent('download')
      await locator.click()
      return readFile(await (await got).path())
    }
    await page.goto(SIM_URL)
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.goto(new URL('/platform/', SIM_URL).href)
    await page.click('#devices')
    await page.fill('#name', BOARD_FILE ? 'Полдень-80' : 'Делитель напряжения')
    await page.click('#create button')
    await page.fill('#author', 'Анна')
    for (const [i, item] of inputs.entries()) {
      if (i === 1 || i === 2) await page.selectOption('#source', { index: i })
      await pick(page.locator('#add'), item)
      await page.locator('#documents button').nth(i).waitFor()
    }
    const bytes = await download(page.locator('#save'))
    const project = await readDevice(new Blob([bytes]))
    assert.deepEqual(project.revisions[2].sources, [project.revisions[1].id])
    for (const [i, item] of inputs.entries())
      assert.deepEqual(Buffer.from(contents(project.revisions[i])), item.buffer)
    const rev = project.revisions.at(-1)
    const other = await append(project, new File(['peer'], 'U2.bin'), 'Борис', rev.document)
    await pick(page.getByText('Добавить редакцию…'), input('U2.bin', Buffer.from('local')))
    await page.locator('#history section').nth(1).waitFor()
    await pick(page.locator('#merge'), input('peer.polden', Buffer.from(JSON.stringify(other))))
    await page.getByText('Конфликт версий').waitFor()
    if (ARCHIVE_DIR) {
      await writeFile(ARCHIVE_DIR + '/Polden-80.polden', bytes)
      await page.screenshot({ path: ARCHIVE_DIR + '/Polden-merge-' + type.name() + '.png', fullPage: true })
    }
    await page.getByText('Выбрать основной').last().click()
    await page.locator('#history section').nth(3).waitFor()
    const restored = await download(page.locator('#save'))
    await page.reload()
    await pick(page.locator('#open'), input('restored.polden', restored))
    await page.locator('#documents button').last().click()
    assert.equal(await page.locator('#history section').count(), 4)
    const bad = JSON.parse(restored)
    bad.revisions[1].sha256 = '0'.repeat(64)
    await pick(page.locator('#open'), input('bad.polden', Buffer.from(JSON.stringify(bad))))
    await page.getByText('Повреждён документ PCB1.ppcb').waitFor()
    assert.equal(await page.locator('#history section').count(), 4)
    await page.setViewportSize({ width: 390, height: 840 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(await download(page.getByText('Скачать файл').first()), firmware)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'offline device, 4 originals, divergent revisions, restore, reopen')
  } finally {
    await browser.close()
  }
}
