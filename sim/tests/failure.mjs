import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    const p = await b.newPage()
    const url = process.env.SIM_URL || 'http://127.0.0.1:18743'
    await p.goto(url)
    await openRC(p)
    await p.waitForSelector('#values strong')
    const codes = await p.evaluate(async () => {
      const { example } = await import('/circuit.js')
      const { simulate } = await import('/run.js')
      const errors = []
      for (const kind of ['short', 'parallel', 'floating', 'size']) {
        const model = example(false)
        if (kind === 'short') model.wires.push({ id: 'W5', a: 'V1.p', b: 'V1.n', bends: [] })
        if (kind === 'parallel') {
          model.components.push({ ...model.components[0], id: 'V2', params: { value: 1 } })
          for (const pin of ['p', 'n'])
            model.wires.push({ id: 'W' + pin, a: 'V1.' + pin, b: 'V2.' + pin, bends: [] })
        }
        if (kind === 'floating') {
          model.components.push({ ...model.components[1], id: 'R3' }, { ...model.components[1], id: 'R4' })
          for (const pin of ['a', 'b'])
            model.wires.push({ id: 'W' + pin, a: 'R3.' + pin, b: 'R4.' + pin, bends: [] })
        }
        if (kind === 'size')
          model.experiments[0] = { mode: 'tran', step: 1e-12, stop: 3600, start: 0, source: null }
        try {
          await simulate(model, 1, new AbortController().signal)
          errors.push('missed')
        } catch (e) {
          errors.push(e.code)
        }
      }
      return errors
    })
    console.log(type.name(), codes)
    assert.deepEqual(codes, ['short', 'engine', 'floating', 'mode'])
    await p.route('**/ngspice.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: 'function createNgspiceModule(){throw new RangeError("Out of memory")}',
      }),
    )
    await p.click('#run')
    await p.locator('#status.error').waitFor({ timeout: 5000 })
    assert.equal(await p.locator('#values strong').count(), 0)
    assert.equal(await p.locator('.component').count(), 4)
    await p.unroute('**/ngspice.js')
    await p.click('#run')
    await p.waitForSelector('#values strong')
    await p.click('[data-id=R1]')
    await p.keyboard.press('Delete')
    await p.click('#run')
    assert.equal(await p.locator('#issues button').count(), 2)
    await p.getByRole('button', { name: 'Подключите вывод C1.a' }).click()
    assert.match(await p.locator('#properties').textContent(), /C1/)
    await p.keyboard.press('Control+z')
    assert(await p.locator('#issues').isHidden())
    await p.click('#run')
    await p.waitForSelector('#values strong')
    console.log(type.name(), 'simulated allocation failure, empty results and successful retry')
  } finally {
    await b.close()
  }
}
