import { openRC } from './start.mjs'
import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const extended = process.argv.includes('--extended')
const cycles = extended ? 240 : 100
for (const type of extended ? [chromium] : [chromium, firefox]) {
  const server = await type.launchServer()
  const monitor = spawn('python3', ['-u', 'tests/pss.py', String(server.process().pid)], {
    stdio: ['pipe', 'inherit', 'inherit'],
  })
  try {
    const b = await type.connect(server.wsEndpoint())
    const p = await b.newPage()
    console.log(type.name(), b.version())
    p.setDefaultTimeout(20000)
    const errors = []
    p.on('pageerror', (err) => errors.push(err.message))
    await p.goto(process.env.SIM_URL || 'http://127.0.0.1:18743')
    await openRC(p)
    await p.waitForSelector('#values strong')
    await p.evaluate(() => {
      window.live = 0
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          window.live++
        }
        terminate() {
          window.live--
          super.terminate()
        }
      }
    })
    const measurements = new Map()
    let maxCancel = 0
    for (let i = 1; i <= cycles; i++) {
      const id = ['rc', 'logic', 'mixed', 'divider'][i % 4]
      const cancel = await p.evaluate(async (id) => {
        const click = (id) => document.getElementById(id).click()
        click('mixed')
        click('run')
        await new Promise((resolve) => setTimeout(resolve, 30))
        if (!window.live) throw Error('Test job finished before cancellation')
        const start = performance.now()
        click('run')
        const elapsed = performance.now() - start
        click('run')
        click(id)
        click('run')
        return elapsed
      }, id)
      maxCancel = Math.max(maxCancel, cancel)
      await p.waitForFunction(() => document.querySelector('#values strong'))
      const { live, values } = await p.evaluate(() => ({
        live: window.live,
        values: document.querySelector('#values').textContent,
      }))
      assert.equal(live, 0)
      if (measurements.has(id)) assert.equal(values, measurements.get(id))
      measurements.set(id, values)
      if (i % 20 === 0) {
        await p.waitForTimeout(1000)
        monitor.stdin.write(i + '\n')
      }
    }
    if (extended) {
      await p.waitForTimeout(30000)
      monitor.stdin.write('idle 30s\n')
      const session = await p.context().newCDPSession(p)
      await session.send('HeapProfiler.collectGarbage')
      await p.waitForTimeout(1500)
      monitor.stdin.write('after GC\n')
      await p.waitForTimeout(300)
    }
    assert.deepEqual(errors, [])
    assert(maxCancel < 500)
    console.log(
      type.name(),
      `${3 * cycles} starts, ${cycles} stops, ${cycles} switches, 0 live jobs, worst stop ms`,
      maxCancel,
    )
  } finally {
    const exit = once(monitor, 'exit')
    monitor.stdin.end()
    await server.close()
    assert.equal((await exit)[0], 0)
  }
}
