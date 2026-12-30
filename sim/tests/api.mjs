import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(20000)
    await page.goto(process.env.SIM_URL)
    await page.click('#offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    await page.click('[data-example="thermostat.psim"]')
    await page.waitForSelector('[data-id=HEAT1]')
    await page.click('#power')
    await page.waitForSelector('[data-id=HEAT1].heating')
    await page.click('#play')
    await page.waitForSelector('#advance:enabled')
    const regs = await page.textContent('#registers')
    const cycle = Number(regs.match(/· (\d+) т/)[1])
    const screen = await page.locator('.lcd-line').allTextContents()
    const result = await page.evaluate(async (cycle) => {
      const api = await import('/api-v1.js')
      const load = async (file) => (await fetch('/Examples/' + file + '.psim')).arrayBuffer()
      const bytes = await load('thermostat')
      const info = await api.check(bytes)
      const manual = await api.run(bytes, { blocks: Math.ceil(cycle / 40000) })
      const frames = manual.read(0, 512).frames
      const match = frames.find((f) => f.cycles === cycle)
      const log = {
        blocks: 8,
        actions: [
          { block: 4, id: 'HEAT1.fault', value: 1 },
          { block: 7, id: 'HEAT1.fault', value: 0 },
        ],
      }
      const replay = await api.replay(bytes, log)
      const copy = replay.read().frames
      const power = copy.map((f) => f.heat[0].power)
      copy[5].heat[0].power = -2
      if (replay.read(5, 1).frames[0].heat[0].power !== 0) throw Error('Aliased trace')
      const fail = async (f) => {
        try {
          await f()
        } catch {
          return true
        }
        return false
      }
      const altered = JSON.parse(new TextDecoder().decode(bytes))
      altered.resources[0].sha256 = '0'.repeat(64)
      const errors = [
        await fail(() => api.check(new TextEncoder().encode(JSON.stringify(altered)).buffer)),
        await fail(() => replay.read(0, 513)),
        await fail(() => api.run(bytes, { blocks: 257 })),
        await fail(() => api.replay(bytes, { blocks: 1, actions: [{ block: 1, id: 'LCD1', value: 1 }] })),
        await fail(() => api.run(bytes, undefined, AbortSignal.abort())),
      ]
      const divider = await api.run(await load('divider'))
      const z = await api.run(await load('z80-chips'), { blocks: 2 })
      const pico = await api.replay(await load('pico2'), log)
      return {
        info,
        match,
        power,
        errors,
        divider: divider.read().lines[0].values[0],
        pc: z.read(2).frames[0].pc,
        powerRV: pico.read().frames.map((f) => f.heat[0].power),
      }
    }, cycle)
    assert.equal(result.info.version, 'polden.sim/1')
    assert.equal(result.info.current, true)
    assert.equal(result.match.cycles, cycle)
    assert.deepEqual(result.match.screens[0].lines, screen)
    assert.ok(regs.includes('ADC0 · ' + result.match.sample.code + ' ·'))
    assert.equal(result.divider, 2.5)
    assert.ok(Number.isInteger(result.pc))
    assert.ok(result.errors.every(Boolean))
    for (const sequence of [result.power, result.powerRV])
      assert.deepEqual([sequence[3], sequence[5], sequence[8]], [5, 0, 5])
    console.log(type.name(), cycle, 'API and UI match · divider, LCD, ADC, sensor failure, Z80 and limits')
  } finally {
    await browser.close()
  }
}
