import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { networks } from '../dist/circuit.js'
import { open } from '../dist/project.js'
import { computer } from '../dist/z80.js'

const wasm = new WebAssembly.Module(await readFile('dist/z80.wasm'))
const original = await readFile('dist/Examples/z80-chips.psim')
function connections(p) {
  const nets = networks(p)
  return [...nets.keys()]
    .sort()
    .map((key) => [key, [...nets.keys()].filter((k) => nets.get(k) === nets.get(key)).sort()])
}
const expected = connections(await open(original))
for (const browser of [chromium, firefox]) {
  const b = await browser.launch()
  try {
    const p = await b.newPage({ viewport: { width: 1760, height: 1010 } })
    const errors = []
    p.on('dialog', (d) => d.accept())
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(12000)
    await p.goto(process.env.SIM_URL)
    const load = async (buffer) => {
      await p.setInputFiles('#file', { name: 'nets.psim', mimeType: 'application/json', buffer })
      await p.waitForSelector('.net-routes .net-data')
    }
    const save = async () => {
      const wait = p.waitForEvent('download')
      await p.click('#download')
      const bytes = await readFile(await (await wait).path())
      const doc = await open(bytes)
      assert.deepEqual(connections(doc), expected)
      return { bytes, doc }
    }
    await load(original)
    await p.click('.net-label[data-id=NET1]')
    await p.waitForSelector('.net-focus')
    assert.equal(await p.locator('.net-label.focused').count(), 4)
    assert.match(await p.textContent('#net-contacts'), /RAM1.a0/)
    assert.equal((await save()).doc.wires.length, 0)
    await p.click('#net-to-wires')
    await p.waitForSelector('.wire')
    const saved = await save()
    assert.equal(saved.doc.wires.length, 3)
    assert.equal(saved.doc.labels.filter((l) => l.text === 'A0').length, 1)
    await p.reload()
    await p.waitForSelector('#projects[open]')
    await load(saved.bytes)
    const cpu = p.locator('.component[data-id=CPU1]')
    const box = await cpu.boundingBox()
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await p.mouse.down()
    await p.mouse.move(box.x + box.width / 2 - 45, box.y + box.height / 2, { steps: 4 })
    await p.mouse.up()
    await p.click('#rotate')
    const { doc } = await save()
    const chip = doc.components.find((c) => c.id === 'CPU1')
    assert.equal(chip.turn, 1)
    assert.notEqual(chip.x, -420)
    const m = computer(doc, wasm)
    m.advance(4000)
    assert.match(m.state().terminals[0].lines.join(''), /POLDEN/)
    assert.deepEqual(errors, [])
    console.log(browser.name(), 'named nets, focus, editable wires, reopen, move, rotate and boot OK')
  } finally {
    await b.close()
  }
}
