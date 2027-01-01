import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolveTracks } from '../dist/copper.js'
import { mouse } from './mouse.mjs'

const source = JSON.parse(await readFile('../sim/tests/pcb/divider.ppcb'))
const original = structuredClone(source)
source.tracks.splice(1, 1)
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    page.setDefaultTimeout(7500)
    const { screen, shot, drag } = mouse(page, type)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const load = async (b) => {
      await page.goto(process.env.PCB_URL)
      await page.setInputFiles('#file', {
        name: 'sample.ppcb',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(b)),
      })
      await page.waitForSelector('[data-track]')
    }
    const save = async () => {
      const event = page.waitForEvent('download')
      await page.click('#save')
      return JSON.parse(await readFile(await (await event).path()))
    }
    const click = async (x, y) => page.mouse.click(...(await screen(x, y)))
    const ghost = page.locator('#board.routing path[stroke-dasharray="1 .6"]')
    function verify(b, index, mode) {
      const t = resolveTracks(b).tracks[index]
      for (let i = 1; i < t.points.length; i++) {
        const dx = Math.abs(t.points[i].x - t.points[i - 1].x),
          dy = Math.abs(t.points[i].y - t.points[i - 1].y)
        assert.ok(Math.max(dx, dy) > 1e-6)
        assert.ok(mode === 'free' || Math.min(dx, dy) < 1e-6 || (mode === '45' && Math.abs(dx - dy) < 1e-6))
      }
    }
    await load(original)
    assert.equal(await page.inputValue('#angle'), '45')
    await page.selectOption('#angle', '90')
    assert.deepEqual(await save(), original)
    await page.reload()
    assert.equal(await page.inputValue('#angle'), '90')
    for (const mode of ['45', '90', 'free']) {
      await load(source)
      await page.selectOption('#angle', mode)
      await page.selectOption('#layer', 'B.Cu')
      await page.fill('#trace-width', '0.55')
      await page.click('#trace')
      await page.click('[data-pad="R1.2"]')
      await click(77, 28)
      await page.keyboard.press('Backspace')
      assert.ok(await page.isDisabled('#back'))
      await page.mouse.move(...(await screen(91, 33)))
      const path = await ghost.getAttribute('d')
      if (mode !== 'free') {
        await page.keyboard.press('b')
        assert.notEqual(await ghost.getAttribute('d'), path)
        await page.keyboard.press('b')
      }
      await click(91, 33)
      await page.mouse.move(...(await screen(70.08, 60)))
      await shot('preview-' + mode)
      const preview = await ghost.getAttribute('d')
      await page.mouse.click(...(await screen(70.08, 60)))
      assert.equal(await page.locator('[data-track="2"]').getAttribute('d'), preview)
      const b = await save()
      assert.equal(b.tracks[2].width, 0.55)
      assert.equal(b.tracks[2].layer, 'B.Cu')
      assert.deepEqual(b.tracks[2].to, original.tracks[1].to)
      verify(b, 2, mode)
      await shot('routed-' + mode)
      await page.click('#undo')
      assert.deepEqual(await save(), source)
      await page.click('#redo')
      assert.deepEqual(await save(), b)
      await load(b)
      assert.deepEqual(await save(), b)
    }
    await load(original)
    await page.selectOption('#angle', '45')
    await page.click('#copper summary')
    await page.selectOption('#tracks', '2')
    await page.click('#convert')
    await page.keyboard.press('Escape')
    assert.deepEqual(await save(), original)
    await page.click('#convert')
    await page.click('#commit-route')
    verify(await save(), 2, '45')
    await page.selectOption('#tracks', '1')
    await drag([85, 40], [82, 40])
    await drag([82, 20], [80, 17])
    const edited = await save()
    verify(edited, 1, '45')
    assert.notDeepEqual(edited.tracks[1].bends, original.tracks[1].bends)
    await page.selectOption('#segment', '1')
    await page.click('#reroute')
    await click(88, 23)
    await page.click('#commit-route')
    const rerouted = await save()
    verify(rerouted, 1, '45')
    assert.notDeepEqual(rerouted.tracks[1].bends, edited.tracks[1].bends)
    await page.click('#undo')
    assert.deepEqual(await save(), edited)
    await load(original)
    await shot('before-move')
    await drag([60, 20], [64, 24])
    await shot('after-move')
    let b = await save()
    assert.equal(b.parts[1].x, 64)
    verify(b, 0, '45')
    verify(b, 1, '45')
    await page.keyboard.press('r')
    const turned = await save()
    assert.notDeepEqual(turned.parts[1].layout, b.parts[1].layout)
    await drag([48, 10], [80, 65])
    await drag([64, 24], [67, 26])
    b = await save()
    assert.deepEqual(
      b.parts.map((p) => p.x),
      [20, 67, 68],
    )
    for (let i = 0; i < 3; i++) verify(b, i, '45')
    await drag([67, 20.92], [0, 35])
    assert.match(await page.textContent('#route-info'), /⚠/)
    assert.deepEqual(await save(), b)
    assert.deepEqual(errors, [])
    console.log(type.name(), 'routing OK')
  } finally {
    await browser.close()
  }
}
