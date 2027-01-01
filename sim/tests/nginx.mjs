import { chromium, firefox } from 'playwright'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import assert from 'node:assert/strict'
const { PLATFORM_URL, CAD_PUBLIC_URL, SIM_PUBLIC_URL, PCB_PUBLIC_URL, TLS_PORT } = process.env
const expected = [PLATFORM_URL, CAD_PUBLIC_URL, SIM_PUBLIC_URL, PCB_PUBLIC_URL]
// Route only the four virtual hosts to the disposable nginx on loopback.
assert.ok(Number(TLS_PORT) > 0 && Number(TLS_PORT) < 65536)
const routes = new Set(expected.map((u) => new URL(u).hostname + ':443'))
const proxy = createServer((req, res) => res.writeHead(403).end())
proxy.on('connect', (req, client, head) => {
  if (!routes.has(req.url)) return client.destroy()
  const dest = connect(Number(TLS_PORT), '127.0.0.1', () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    dest.write(head)
    client.pipe(dest).pipe(client)
  })
  client.on('error', () => dest.destroy())
  dest.on('error', () => client.destroy())
  client.on('close', () => dest.destroy())
})
await new Promise((ok) => proxy.listen(0, '127.0.0.1', ok))
try {
  for (const engine of [chromium, firefox]) {
    const b = await engine.launch({ proxy: { server: 'http://127.0.0.1:' + proxy.address().port } })
    try {
      const page = await b.newPage({ ignoreHTTPSErrors: true })
      await page.goto(PLATFORM_URL)
      const links = await Promise.all(
        ['cad', 'sim', 'pcb'].map((id) => page.getAttribute('#launch-' + id, 'href')),
      )
      assert.deepEqual(links, expected.slice(1))
      for (const url of links) {
        assert.equal((await page.goto(url)).status(), 200)
        assert.equal(await page.getAttribute('#platform-home', 'href'), PLATFORM_URL)
      }
      await page.goto(SIM_PUBLIC_URL)
      await page.click('[data-example="z80-chips.psim"]')
      await page.waitForSelector('[data-id=CPU1]')
      await page.click('#filemenu summary')
      await page.click('#pcb-transfer')
      const board = page.frameLocator('#pcb iframe')
      await board.locator('#net').selectOption({ label: 'A0 · стенд' })
      assert.equal(await board.locator('body').evaluate(() => location.origin), PCB_PUBLIC_URL)
      console.log(engine.name(), 'OK TLS', expected, 'and Z80 transfer')
    } finally {
      await b.close()
    }
  }
} finally {
  proxy.close()
}
