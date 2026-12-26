import { chromium, firefox } from 'playwright'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
for (const browserType of [chromium, firefox]) {
  let version = 'old'
  const server = createServer((req, res) => {
    const file = req.url.slice(1) || 'index.html'
    if (!/^[a-zA-Z0-9._-]+$/.test(file) || file === 'favicon.ico') return res.writeHead(404).end()
    const data = readFileSync('dist/' + file)
    res.setHeader(
      'content-type',
      { js: 'text/javascript', html: 'text/html', wasm: 'application/wasm', css: 'text/css' }[
        file.split('.').at(-1)
      ] || 'text/plain',
    )
    res.end(
      file === 'sw.js'
        ? data.toString().replace('polden-sim-', 'polden-sim-' + version + '-')
        : file === 'index.html'
          ? data.toString().replace('<body>', '<body data-version="' + version + '">')
          : data,
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port
  const b = await browserType.launch()
  try {
    const c = await b.newContext(),
      p = await c.newPage()
    await p.goto(url)
    await p.click('#filemenu summary')
    await p.click('#offline')
    await p.waitForFunction(() => !!navigator.serviceWorker.controller)
    version = 'new'
    await p.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update()
    })
    await p.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready
      if (!reg.waiting)
        await new Promise((resolve) =>
          reg.installing.addEventListener('statechange', resolve, { once: true }),
        )
    })
    assert.match(await p.evaluate(async () => await (await fetch('/')).text()), /data-version="old"/)
    await p.close()
    await new Promise((resolve) => setTimeout(resolve, 750))
    const next = await c.newPage()
    await next.goto(url)
    assert.equal(
      await next.evaluate(
        async () =>
          (await caches.keys()).length === 1 && (await caches.keys())[0].startsWith('polden-sim-new'),
      ),
      true,
    )
    await c.setOffline(true)
    await next.reload()
    assert.equal(await next.locator('body').getAttribute('data-version'), 'new')
    console.log(browserType.name(), 'cache upgrade OK')
  } finally {
    await b.close()
    server.close()
  }
}
