import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

let saved
for (const browser of [chromium, firefox]) {
  const b = await browser.launch()
  let p
  try {
    const errors = []
    const click = (id) => p.click('#' + id)
    const values = () => p.locator('#values strong').allTextContents()
    const download = async (id) => {
      const pending = p.waitForEvent('download')
      await click(id)
      return readFile(await (await pending).path())
    }
    const profile = async () => {
      p = await b.newPage({ viewport: { width: 1250, height: 720 } })
      p.setDefaultTimeout(15000)
      p.on('dialog', (d) => d.accept())
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(process.env.SIM_URL)
      await openRC(p)
      await p.waitForSelector('#values strong')
    }
    const example = async (name) => {
      await click('choose')
      await p.click('[data-example="' + name + '.psim"]')
      await p.waitForSelector(name === 'counter' ? '[data-id=BTN1]' : '[data-id=POT1]')
      await click('operate')
    }
    async function step() {
      await click('advance')
      await p.waitForSelector('#advance:enabled')
    }
    const count = async () => (await values()).reverse().join('')
    const complete = () =>
      p.waitForFunction(() => document.querySelector('#status').textContent.includes('Расчёт завершён'))
    await profile()
    await example('counter')
    await step()
    assert.equal(await count(), '00')
    const press = p.locator('#inputs button').first()
    const toggle = p.locator('#inputs button').last()
    for (const [i, expected] of ['01', '10', '10', '11', '00'].entries()) {
      if (i === 2 || i === 3) {
        if (i === 2) await toggle.click()
        else await toggle.press('Enter')
        await step()
      }
      if (i % 2) await press.press('Space')
      else await press.click()
      await step()
      assert.equal(await count(), expected)
      await step()
      assert.equal(await count(), expected)
    }
    assert.equal(await p.locator('#journal li').count(), 12)
    await click('record')
    const bytes = await download('download')
    saved ??= bytes
    assert.deepEqual(bytes, saved)
    const log = JSON.parse(bytes).recording
    assert.equal(log.actions.length, 12)
    await click('operate')
    await click('play')
    await p.waitForSelector('#values strong')
    await click('play')
    await p.waitForSelector('#advance:enabled')
    const frozen = await p.textContent('#elapsed')
    await p.waitForTimeout(220)
    assert.equal(await p.textContent('#elapsed'), frozen)
    await click('play')
    await p.waitForFunction((t) => document.querySelector('#elapsed').textContent !== t, frozen)
    await click('reset')
    assert.deepEqual(await values(), [])
    await click('leave')
    await p.context().close()
    await profile()
    await click('choose')
    await click('offline')
    await p.waitForFunction(() => navigator.serviceWorker.controller)
    await p.context().setOffline(true)
    await p.reload()
    await openRC(p)
    await p.waitForSelector('#values strong')
    await p.setInputFiles('#file', { name: 'counter.psim', mimeType: 'application/json', buffer: saved })
    await p.waitForSelector('[data-id=BTN1]')
    await click('operate')
    await click('replay')
    await complete()
    assert.equal(await count(), '00')
    assert.equal(await p.locator('#journal li').count(), 12)
    const trace = await download('csv')
    const events = await download('events')
    const q0 = JSON.parse(events).find((e) => e.name === 'FF1.q')
    assert.deepEqual(
      q0.points.map((e) => e.value[0]),
      ['0', '1', '0', '1', '0'],
    )
    await click('replay')
    await complete()
    assert.deepEqual(await download('events'), events)
    assert.deepEqual(await download('csv'), trace)
    // A replay with a different display cadence must preserve every sample and edge.
    const delayed = await p.evaluate(async (file) => {
      const { simulate } = await import('/run.js')
      const { csv } = await import('/measure.js')
      const { scope } = await import('/scope.js')
      const model = JSON.parse(file)
      const slow = await simulate(model, 1, new AbortController().signal, async (data, tick) => {
        if (tick % 8 === 0) {
          scope(data, model, () => {})
          await new Promise((resolve) => requestAnimationFrame(resolve))
        }
        return model.recording.actions.find((action) => action.tick === tick)
      })
      const api = await import('/api-v1.js')
      const handle = await api.replay(new TextEncoder().encode(file).buffer)
      const pages = []
      for (let offset = 0; offset < handle.count; offset += 128) pages.push(handle.read(offset, 128))
      const combined = {
        x: pages.flatMap((p) => p.x),
        lines: pages[0].lines.map((l, i) => ({ ...l, values: pages.flatMap((p) => p.lines[i].values) })),
        events: pages[0].events.map((e, i) => ({ ...e, points: pages.flatMap((p) => p.events[i].points) })),
      }
      const rc = await (await fetch('/Examples/rc.psim')).json()
      const ctrl = new AbortController()
      const failure = async (p, signal, callback) => {
        try {
          await simulate(p, 2, signal, callback)
          return 'unexpected success'
        } catch (e) {
          return [e.name, e.message]
        }
      }
      const abort = await failure(rc, ctrl.signal, async () => ctrl.abort())
      rc.experiments[0].step = 2e-7
      const limit = await failure(rc, new AbortController().signal, async () => {})
      return {
        events: slow.events,
        trace: csv(slow, 'с'),
        apiEvents: combined.events,
        apiTrace: csv(combined, 'с'),
        abort,
        limit,
      }
    }, saved.toString())
    assert.deepEqual(delayed.apiEvents, JSON.parse(events))
    assert.equal(delayed.apiTrace, trace.toString())
    assert.deepEqual(delayed.events, JSON.parse(events))
    assert.equal(delayed.trace, trace.toString())
    assert.equal(delayed.abort[0], 'AbortError')
    assert.match(delayed.limit[1], /12 000/)
    await click('leave')
    await example('counter')
    await click('replay')
    await complete()
    const extra = JSON.parse(await download('events')).find((e) => e.name === 'BTN1.d')
    assert.equal(extra.points.filter((e) => e.value[0] === '1').length, 6)
    assert.equal(await count(), '01')
    await click('leave')
    await example('sensor')
    await step()
    assert.deepEqual(await values(), ['4 В', '1'])
    const pot = p.locator('#inputs input').last()
    const sensor = p.locator('#inputs input').first()
    const bounds = await pot.boundingBox()
    await p.mouse.click(bounds.x + 4, bounds.y + bounds.height / 2)
    await step()
    assert.equal((await values())[1], '0')
    await pot.press('End')
    await step()
    assert.equal((await values())[1], '1')
    await sensor.press('Home')
    await step()
    assert.equal((await values())[1], '0')
    await click('reset')
    await click('replay')
    await complete()
    assert.deepEqual(await values(), ['4 В', '1'])
    const changes = JSON.parse(await download('events')).find((e) => e.name === 'ADC1.b')
    assert.deepEqual(
      changes.points
        .map((e) => e.value[0])
        .filter((v) => v === '1' || v === '0')
        .slice(-5),
      ['1', '0', '1', '0', '1'],
    )
    assert.deepEqual(errors, [])
    console.log(
      browser.name(),
      'pause, count, inhibit, resume, reset, transfer, replay, extra edge and ADC OK',
    )
  } catch (e) {
    console.error(
      await p.textContent('#status'),
      await p.textContent('#elapsed'),
      await p.textContent('#journal'),
    )
    throw e
  } finally {
    await b.close()
  }
}
