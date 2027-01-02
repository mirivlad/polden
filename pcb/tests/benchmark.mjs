import { chromium } from 'playwright'
import { readFileSync, writeFileSync } from 'node:fs'
import { mouse } from './mouse.mjs'

const divider = JSON.parse(readFileSync('../sim/tests/pcb/divider.ppcb'))
function tile(n) {
  const board = { ...divider, width: 115 * n, height: 80 * n, parts: [], nets: [], tracks: [] }
  for (let i = 0; i < n * n; i++) {
    const dx = (i % n) * 115,
      dy = Math.floor(i / n) * 80
    const copy = structuredClone(divider)
    for (const p of copy.parts) {
      p.x += dx
      p.y += dy
      p.ref += '_' + i
      for (const pin of p.pins) pin.net += board.nets.length
    }
    for (const t of copy.tracks) {
      t.from.ref += '_' + i
      t.to.ref += '_' + i
      for (const p of t.bends) {
        p.x += dx
        p.y += dy
      }
    }
    for (const net of copy.nets) net.names = net.names.map((x) => x + '_' + i)
    board.parts.push(...copy.parts)
    board.nets.push(...copy.nets)
    board.tracks.push(...copy.tracks)
  }
  board.tracks.splice(1, 1)
  return board
}
const browser = await chromium.launch()
try {
  console.log(browser.version())
  for (const n of [1, 10]) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    page.setDefaultTimeout(6000)
    page.on('pageerror', console.error)
    await page.goto(process.env.PCB_URL)
    const { screen, shot } = mouse(page, chromium)
    const b = tile(n)
    const buffer = Buffer.from(JSON.stringify(b))
    if (process.env.PCB_SHOTS) writeFileSync(process.env.PCB_SHOTS + '/tile' + n + '.ppcb', buffer)
    await page.setInputFiles('#file', { name: 'tile.ppcb', mimeType: 'application/json', buffer })
    await page.waitForSelector('[data-track]')
    await shot('tile' + n)
    console.log(b.parts.length, b.tracks.length)
    await page.evaluate(() => {
      let at
      window.samples = []
      for (const name of ['pointermove', 'wheel']) {
        window.addEventListener(
          name,
          () => {
            at = performance.now()
          },
          true,
        )
        window.addEventListener(name, () => window.samples.push(performance.now() - at))
      }
    })
    const box = await page.locator('#board').boundingBox()
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2
    for (const name of ['cursor', 'pan', 'zoom', 'route']) {
      if (name === 'route') {
        await page.click('#fit')
        await page.click('#trace')
        await page.mouse.click(...(await screen(65.08, 20)))
        await page.waitForSelector('#board.routing path[stroke-dasharray="1 .6"]', { state: 'attached' })
      }
      await page.mouse.move(x, y)
      if (name === 'pan') await page.mouse.down({ button: 'middle' })
      await page.evaluate(() => (window.samples.length = 0))
      for (let i = 0; i < 60; i++) {
        if (name === 'zoom') await page.mouse.wheel(0, i % 2 ? 40 : -40)
        else await page.mouse.move(x + Math.sin(i * 0.15) * 112, y + Math.cos(i * 0.15) * 90)
      }
      if (name === 'pan') await page.mouse.up({ button: 'middle' })
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      const s = await page.evaluate(() => window.samples.slice(5).sort((a, b) => a - b))
      console.log(name, s.length, s[Math.floor(s.length * 0.5)], s[Math.floor(s.length * 0.95)])
    }
    await page.keyboard.press('Escape')
    if (n === 1) {
      const modern = !!(await page.locator('#angle').count())
      const click = async (x, y) => page.mouse.click(...(await screen(x, y)))
      const times = []
      for (let i = 0; i < 6; i++) {
        await page.mouse.move(...(await screen(65.08, 20)))
        const start = performance.now()
        if (modern) await page.keyboard.press('x')
        else {
          await page.click('#trace')
          await click(65.08, 20)
        }
        await click(85, 20)
        await click(85, 60)
        await click(70.08, 60)
        await page.waitForSelector('[data-track="2"]')
        times.push(Math.round(performance.now() - start))
        await page.keyboard.press('Control+z')
        await page.waitForSelector('[data-track="2"]', { state: 'detached' })
      }
      console.log('route actions', modern ? 4 : 5, 'ms', times)
      await page.keyboard.press('Control+y')
      const moves = []
      for (let i = 0; i < 6; i++) {
        const a = await screen(60, 20)
        const z = await screen(64, 24)
        await page.mouse.move(...a)
        const start = performance.now()
        await page.mouse.down()
        await page.mouse.move(...z, { steps: 12 })
        await page.mouse.up()
        await page.waitForFunction(() => document.querySelector('#x').value === '64')
        moves.push(Math.round(performance.now() - start))
        await page.keyboard.press('Control+z')
      }
      console.log('component drag', moves)
      await page.click('#exchange summary')
      const event = page.waitForEvent('download')
      await page.click('#to-kicad')
      if (process.env.PCB_SHOTS) await (await event).saveAs(process.env.PCB_SHOTS + '/divider.kicad_pcb')
    }
    await page.close()
  }
} finally {
  await browser.close()
}
