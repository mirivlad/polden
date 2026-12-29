import { readFile } from 'node:fs/promises'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 2048, height: 1170 } })
    page.setDefaultTimeout(11000)
    page.on('dialog', (d) => d.accept())
    await page.goto(process.env.SIM_URL)
    const result = await page.evaluate(async () => {
      const { blank } = await import('/project.js')
      const { stockParts, offsets } = await import('/parts.js')
      const { simulate } = await import('/run.js')
      const delays = {}
      for (const name of [
        'К155ЛИ1',
        'К555ЛИ1',
        'SN74LS08N',
        'К555ЛЕ1',
        'КР1533ЛН1',
        'К555ЛП5',
        'К555ЛА2',
        'SN74LS11N',
        'К555ЛЛ1',
      ]) {
        const part = stockParts.find((p) => p.marking === name)
        const p = blank()
        p.experiments[0] = { mode: 'tran', step: 1e-9, start: 0, stop: 1.5e-6, source: null }
        function add(id, model, params = {}) {
          const c = { id, model, params, x: 0, y: 0, turn: 0 }
          p.components.push(c)
          return c
        }
        const wire = (a, b) => p.wires.push({ id: 'W' + p.wires.length, a, b, bends: [] })
        Object.assign(add('DD1', 'TTL'), { part, offsets: offsets(part) })
        add('V1', 'V', { value: 5 })
        add('G1', 'G')
        add('CLK1', 'CLK', { frequency: 1e6, start: 1e-7 })
        const kind = part.behavior.kind
        add('IN1', 'IN', { level: Number(['and2x4', 'and3x3', 'nand8'].includes(kind)) })
        wire('V1.p', 'DD1.vcc')
        wire('V1.n', 'DD1.gnd')
        wire('V1.n', 'G1.g')
        const input = kind === 'nand8' ? 'a0' : 'a1',
          output = kind === 'nand8' ? 'y' : 'y1'
        for (const [role, id] of Object.entries(part.behavior.ports)) {
          if (part.package.pins[id - 1].direction !== 'input') continue
          wire(role === input ? 'CLK1.d' : 'IN1.d', 'DD1.' + role)
        }
        p.probes.push({ id: 'P1', at: 'DD1.' + output, quantity: 'logic', reference: null })
        const data = await simulate(p, 1, new AbortController().signal)
        const edges = (role) =>
          data.events.find((e) => e.name === 'DD1.' + role).points.filter((e) => e.step >= 1e-7)
        const a = edges(input),
          y = edges(output)
        if (a.length < 2 || y.length < 2) throw Error('Нет переключений ' + name)
        delays[name] = [0, 1].map((i) => Math.round((y[i].step - a[i].step) * 1e9))
      }
      return delays
    })
    console.log(type.name(), result)
    assert.deepEqual(result, {
      К155ЛИ1: [27, 19],
      К555ЛИ1: [24, 24],
      SN74LS08N: [15, 20],
      К555ЛЕ1: [15, 15],
      КР1533ЛН1: [12, 12],
      К555ЛП5: [30, 22],
      К555ЛА2: [35, 20],
      SN74LS11N: [15, 20],
      К555ЛЛ1: [22, 22],
    })
    const p = JSON.parse(await readFile('dist/Examples/z80-chips.psim'))
    p.components.find((c) => c.model === 'ZGEN').params.frequency = 14e6
    p.labels.find((l) => l.at === 'ZGEN1.clk').text = 'F14'
    await page.setInputFiles('#file', {
      name: 'divider.psim',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(p)),
    })
    await page.waitForSelector('[data-id=CPU1]')
    const click = (id) => page.click('#' + id)
    const select = () => page.click('.component[data-id=DD2]')
    await click('fit')
    await click('part-open')
    for (const [id, value] of Object.entries({ query: 'k555ie5', v: '5', ns: '70', in: '4', out: '4' }))
      await page.fill('#part-' + id, value)
    assert.match(await page.textContent('#part-list'), /К555ИЕ5/)
    await click('part-place')
    const pt = await page.locator('#sheet').evaluate((svg) => {
      const { x, y } = new DOMPoint(100, -345).matrixTransform(svg.getScreenCTM())
      return { x, y }
    })
    await page.mouse.click(pt.x, pt.y)
    await select()
    await click('edit-pins')
    await click('pin-list summary')
    await page.fill('#pin-sequence', 'F7 GND GND – VCC – – – CLK GND – F7 – F14')
    await click('pin-apply')
    await click('pin-labels button[type=submit]')
    const run = async () => {
      await click('power')
      await page.waitForFunction(() =>
        document.querySelector('#z-map')?.textContent.includes('CLK 3500000 Гц'),
      )
      await page.waitForFunction(() => document.querySelector('.tty-line')?.textContent.includes('POLDEN'))
      await click('play')
      await page.waitForSelector('#advance:enabled')
      const regs = await page.textContent('#z-reg')
      await click('z-analyze')
      const panel = page.locator('#logic-analyzer')
      const values = page.locator('#logic-results output')
      await values.first().waitFor()
      assert.match(await values.nth(0).textContent(), /14 МГц/)
      assert.match(await values.nth(1).textContent(), /7 МГц/)
      assert.match(await values.nth(2).textContent(), /3,5 МГц/)
      await page.selectOption('#logic-scale', '64')
      const plot = page.locator('#logic-plot')
      const w = (await plot.boundingBox()).width
      await plot.click({ position: { x: w * 0.25 + 1, y: 65 }, modifiers: ['Shift'] })
      await plot.click({ position: { x: w * 0.375 + 1, y: 65 } })
      assert.match(await page.textContent('#logic-time'), /Δt 285,714 нс/)
      await plot.press('ArrowRight')
      assert.match(await page.textContent('#logic-time'), /Δt 321,429 нс/)
      await page.selectOption('#logic-scale', '128')
      await page.locator('#logic-signals select').nth(3).selectOption('RFSH')
      assert.equal(await page.textContent('#z-reg'), regs)
      const ticks = Number(regs.match(/(\d+) т\./)[1])
      await click('z-tick')
      await page.waitForSelector('#advance:enabled')
      assert((await page.textContent('#logic-rate')).endsWith(ticks + 1 + ' T'))
      await click('logic-close')
      assert(await panel.isHidden())
      await click('z-analyze')
      await values.first().waitFor()
      await click('leave')
      assert(await panel.isHidden())
    }
    await run()
    await select()
    await page.getByText('Паспорт и выводы…', { exact: true }).click()
    await click('part-compare')
    await page.fill('#part-query', 'SN74LS93N')
    await click('part-replace')
    const download = page.waitForEvent('download')
    await click('download')
    const copy = await readFile(await (await download).path())
    assert.equal(JSON.parse(copy).components.find((c) => c.id === 'DD2').part.marking, 'SN74LS93N')
    await page.reload()
    await page.waitForSelector('#projects[open]')
    await page.setInputFiles('#file', { name: 'reopen.psim', mimeType: 'application/json', buffer: copy })
    await page.waitForSelector('[data-id=DD2]')
    await run()
    console.log(type.name(), 'К555ИЕ5 → SN74LS93N, 14 MHz / 4, monitor, reopen OK')
  } finally {
    await browser.close()
  }
}
