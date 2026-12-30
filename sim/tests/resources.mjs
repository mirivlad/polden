import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const url = process.env.SIM_URL
const model = Buffer.from('{"type":"D","Is":1e-12,"N":1.5}\n')
const binary = Buffer.from([0, 255, 0, 1, 200])
const file = (name, buffer) => ({ name, buffer, mimeType: 'application/octet-stream' })
const diode = JSON.parse(await readFile('tests/v1/divider.psim'))
diode.title = 'Диод'
Object.assign(diode.components[2], { id: 'D1', model: 'D', params: {} })
diode.wires[1].b = diode.probes[0].at = 'D1.a'
diode.wires[3].a = 'D1.k'
let portable, expected
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    let p
    const errors = []
    const profile = async () => {
      p = await b.newPage({ viewport: { width: 1024, height: 700 } })
      p.setDefaultTimeout(7500)
      p.on('dialog', (d) => d.accept())
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(url)
      await openRC(p)
      await p.waitForSelector('#values strong')
    }
    const menu = async (id) => {
      if (id !== 'files' && !(await p.isVisible('#projects'))) await p.click('#choose')
      await p.click('#' + id)
    }
    const download = async (loc) => {
      const pending = p.waitForEvent('download')
      await loc.click()
      return readFile(await (await pending).path())
    }
    const save = () => download(p.locator('#download'))
    const run = async () => {
      await p.click('#run')
      await p.waitForSelector('#values strong')
      return p.locator('#values').textContent()
    }
    const load = async (bytes) => {
      await p.setInputFiles('#file', file('test.psim', bytes))
      await p.waitForFunction(() => document.querySelector('#status').textContent === 'Проект открыт')
    }
    const add = async (name, bytes) => {
      await p.setInputFiles('#attachment', file(name, bytes))
      await p.fill('#file-source', 'Проверка СИМ')
      await p.fill('#file-license', 'CC0')
      await p.click('#attach-submit')
      await p.getByRole('button', { name: 'Скачать ' + name }).waitFor()
    }
    await profile()
    const old = JSON.stringify(diode)
    await p.evaluate(
      (text) => localStorage.setItem('polden-sim:1:legacy', JSON.stringify({ time: 1, text })),
      old,
    )
    await menu('drafts')
    await p.getByRole('button', { name: 'Открыть', exact: true }).click()
    assert.deepEqual(JSON.parse(await save()), diode)
    const baseline = await run()
    await menu('files')
    await add('diode.json', model)
    await add('rom.bin', binary)
    await p.keyboard.press('Escape')
    await p.click('#undo')
    assert.equal(JSON.parse(await save()).resources.length, 1)
    await p.click('#redo')
    await p.click('[data-id=D1]')
    await p.selectOption('#properties select', { index: 1 })
    const value = await run()
    assert.notEqual(value, baseline)
    const bytes = await save()
    assert.equal(JSON.parse(bytes).resources.length, 2)
    if (!portable) {
      portable = bytes
      expected = value
    }
    await p.reload()
    await menu('drafts')
    await p.getByRole('button', { name: 'Открыть', exact: true }).first().click()
    assert.deepEqual(await save(), bytes)
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('polden-sim:1:legacy')).text), old)
    await p.close()
    await profile()
    await menu('offline')
    await p.waitForFunction(() => navigator.serviceWorker.controller)
    await p.context().setOffline(true)
    await p.reload()
    await openRC(p)
    await p.waitForSelector('#values strong')
    assert.equal(
      await p.evaluate(() => Object.keys(localStorage).filter((k) => k !== 'polden-sim:recent').length),
      0,
    )
    await load(portable)
    assert.equal(await run(), expected)
    await menu('files')
    assert(await p.getByRole('button', { name: 'Удалить diode.json' }).isDisabled())
    for (const [name, bytes] of [
      ['diode.json', model],
      ['rom.bin', binary],
    ])
      assert.deepEqual(await download(p.getByRole('button', { name: 'Скачать ' + name })), bytes)
    await p.keyboard.press('Escape')
    for (const [change, match] of [
      [(doc) => (doc.resources[1].data = 'AAAAAAA='), 'SHA-256'],
      [(doc) => doc.resources.shift(), 'D1'],
      [(doc) => (doc.schemaVersion = 999), 'Версия'],
    ]) {
      const doc = JSON.parse(portable)
      change(doc)
      await p.setInputFiles('#file', file('bad.psim', Buffer.from(JSON.stringify(doc))))
      await p.waitForFunction((s) => document.querySelector('#status').textContent.includes(s), match)
      assert.equal(await p.locator('#values').textContent(), expected)
      assert.deepEqual(await save(), portable)
    }
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'v1 → v2, undo, draft, clean offline profile, original files, invalid imports OK',
      baseline,
      value,
    )
  } finally {
    await b.close()
  }
}
