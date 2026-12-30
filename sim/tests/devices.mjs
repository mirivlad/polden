import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
for (const type of [chromium, firefox]) {
  const b = await type.launch()
  try {
    for (const [name, id] of [
      ['kt315', 'Q1'],
      ['feedback', 'Q2'],
      ['scr-control', 'VS1'],
      ['xor', 'DD1'],
    ]) {
      const page = await b.newPage({ viewport: { width: 1680, height: 980 } })
      page.setDefaultTimeout(15000)
      page.on('dialog', (d) => d.accept())
      await page.goto(process.env.SIM_URL)
      await page.waitForSelector('#projects[open]')
      await page.click(`[data-example="${name}.psim"]`)
      await page.waitForSelector(`[data-id=${id}]`)
      const pending = page.waitForEvent('download')
      await page.click('#download')
      const buffer = await readFile(await (await pending).path())
      await page.close()
      const fresh = await b.newPage({ viewport: { width: 1680, height: 980 } })
      fresh.setDefaultTimeout(15000)
      fresh.on('dialog', (d) => d.accept())
      await fresh.goto(process.env.SIM_URL)
      await fresh.click('#offline')
      await fresh.waitForFunction(() => navigator.serviceWorker.controller)
      await fresh.context().setOffline(true)
      await fresh.reload()
      await fresh.setInputFiles('#file', { name: name + '.psim', mimeType: 'application/json', buffer })
      await fresh.waitForSelector(`[data-id=${id}]`)
      await fresh.click('#run')
      await fresh.waitForSelector('#values strong')
      if (process.env.DEVICE_SCREEN)
        await fresh
          .locator('#sheet')
          .screenshot({ path: process.env.DEVICE_SCREEN + name + type.name() + '.png' })
      const measurements = await fresh.evaluate(
        async ({ bytes, name }) => {
          const { open, withVariant, selectMode } = await import('/project.js')
          const { simulate } = await import('/run.js')
          const p = await open(new Uint8Array(bytes))
          const run = async (m) => simulate(m, 1, new AbortController().signal)
          const op = async (m) => (await run(m)).lines.map((l) => l.values[0])
          if (name === 'feedback') {
            const points = [await op(p)]
            for (const v of p.variants) points.push(await op(withVariant(p, v)))
            return points
          }
          if (name === 'scr-control') {
            async function current(m) {
              const r = await run(m)
              return [500, 1400, 2400, 3400].map((t) => {
                const i = r.x.findIndex((x) => x >= t * 1e-6)
                return (r.lines[0].values[i] - r.lines[1].values[i]) * 10
              })
            }
            const normal = await current(p)
            const weak = await current(withVariant(p, p.variants[0]))
            p.components.find((c) => c.id === 'V2').params.frequency = 1000
            return { normal, weak, full: await current(p) }
          }
          if (name === 'xor') {
            async function table() {
              const rows = []
              for (let n = 0; n < 4; n++) {
                p.components.find((c) => c.id === 'IN1').params.level = n >> 1
                p.components.find((c) => c.id === 'IN2').params.level = n & 1
                rows.push((await run(p)).lines[0].values.at(-1))
              }
              return rows
            }
            const { erc } = await import('/circuit.js')
            const unpowered = structuredClone(p)
            unpowered.wires = unpowered.wires.filter((w) => w.b !== 'DD1.vcc')
            const issues = erc(unpowered).map((i) => i.message)
            const pulse = structuredClone(p)
            Object.assign(
              pulse.components.find((c) => c.id === 'IN1'),
              { model: 'CLK', params: { frequency: 1e6, start: 1e-7 } },
            )
            pulse.components.find((c) => c.id === 'IN2').params.level = 1
            const result = await run(pulse)
            const edges = (name) =>
              result.events.find((e) => e.name === name).points.filter((e) => e.step >= 1e-7)
            const delays = edges('DD1.y1')
              .slice(0, 2)
              .map((e, i) => Math.round((e.step - edges('DD1.a1')[i].step) * 1e9))
            const normal = await table()
            p.wires.find((w) => w.b === 'DD1.a4').a = 'DD1.y3'
            return { normal, issues, delays, fault: await table() }
          }
          const bias = await op(p)
          const fault = await op(withVariant(p, p.variants[1]))
          const reversed = structuredClone(p)
          const swap = { 'Q1.c': 'Q1.e', 'Q1.e': 'Q1.c' }
          for (const w of reversed.wires) {
            w.a = swap[w.a] ?? w.a
            w.b = swap[w.b] ?? w.b
          }
          const inverted = await op(reversed)
          const limits = []
          for (const Bf of [50, 350]) {
            const copy = structuredClone(p)
            copy.components.find((c) => c.id === 'Q1').part.behavior.parameters.Bf = Bf
            limits.push((await op(copy))[1])
          }
          selectMode(p, 'tran')
          async function gain(m) {
            const r = await run(m)
            const offset = r.x.findIndex((t) => t >= 0.11)
            const pp = (i) => {
              const y = r.lines[i].values.slice(offset)
              return Math.max(...y) - Math.min(...y)
            }
            return pp(0) / pp(4)
          }
          const clipped = withVariant(p, p.variants[0])
          clipped.components.find((c) => c.id === 'Vsin1').params.value = 2
          return {
            inverted,
            overdrive: await gain(clipped),
            bias,
            fault,
            limits,
            gain: await gain(p),
            loaded: await gain(withVariant(p, p.variants[0])),
          }
        },
        { bytes: Array.from(buffer), name },
      )
      console.log(type.name(), measurements)
      await fresh.close()
      if (name === 'feedback') {
        const expected = [5.03, 5.04, 5.01, 5.18, 7.88, 4.96]
        assert.equal(measurements.length, expected.length)
        measurements.forEach(([out], i) => assert(Math.abs(out - expected[i]) < 0.02))
        for (const [i, load] of [470, 1000, 220, 470].entries())
          assert(measurements[i][0] / load < 0.025)
        assert(measurements[5][0] / 100 > 0.025)
        assert(measurements[4][2] < 0.002)
        continue
      }
      if (name === 'scr-control') {
        const pulses = (values) =>
          values.map((mA) => {
            assert(Math.abs(mA) < 0.01 || Math.abs(mA - 42.1) < 0.2)
            return Number(mA > 40)
          })
        assert.deepEqual(pulses(measurements.normal), [1, 0, 1, 0])
        assert.deepEqual(pulses(measurements.weak), [0, 0, 0, 0])
        assert.deepEqual(pulses(measurements.full), [1, 1, 1, 1])
        continue
      }
      if (name === 'xor') {
        assert.match(measurements.issues.join(' '), /нет питания №14 VCC/)
        assert.deepEqual(measurements.delays, [15, 22])
        assert.deepEqual(measurements.normal, [0, 1, 1, 0])
        assert.deepEqual(measurements.fault, [0, 1, 0, 0])
        continue
      }
      assert(measurements.bias[1] > 6 && measurements.bias[1] < 9)
      assert(measurements.fault[1] > 11.99)
      assert(Math.abs(measurements.gain - 2.42) < 0.02)
      assert(Math.abs(measurements.loaded - 0.75) < 0.02)
      assert(Math.abs(measurements.overdrive - 0.65) < 0.02)
      assert(measurements.inverted[1] < 0.3 && measurements.inverted[3] > 11.5)
      assert(Math.abs(measurements.bias[2] - 2.05) < 0.02)
      assert(Math.abs(measurements.fault[2] - 0.25) < 0.01)
      assert(measurements.limits[0] > 7.9 && measurements.limits[0] < 8.1)
      assert(measurements.limits[1] > 7.3 && measurements.limits[1] < 7.5)
    }
  } finally {
    await b.close()
  }
}
