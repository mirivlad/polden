import { chromium, firefox } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import https from 'node:https'

// Exercise the actual Compose stack and a TLS reverse proxy, using disposable DNS names.
const project = process.argv[2]
assert.match(project, /^polden-deploy-test-\d+-\d+$/)
const names = [
  'work.polden.localhost',
  'cad.polden.localhost',
  'lab.polden.localhost',
  'board.polden.localhost',
]
const dir = mkdtempSync(join(tmpdir(), 'polden-https-'))
const key = join(dir, 'key.pem')
const cert = join(dir, 'cert.pem')
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=work.polden.localhost',
    '-addext',
    'subjectAltName=' + names.map((n) => 'DNS:' + n).join(','),
    '-keyout',
    key,
    '-out',
    cert,
  ],
  { stdio: 'ignore' },
)
const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const { host } = req.headers
  if (!names.includes(host.split(':')[0])) return res.writeHead(400).end()
  const port = host.startsWith('cad.') ? process.env.POLDEN_PORT : process.env.SIM_PORT
  const proxy = http.request(
    { hostname: '127.0.0.1', port, path: req.url, headers: req.headers, method: req.method },
    (r) => {
      res.writeHead(r.statusCode, r.headers)
      r.pipe(res)
    },
  )
  proxy.on('error', () => res.writeHead(502).end())
  req.pipe(proxy)
})
rmSync(dir, { recursive: true })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const [home, cad, sim, pcb] = names.map((n) => 'https://' + n + ':' + server.address().port)
try {
  execFileSync(
    'docker',
    [
      'compose',
      '--env-file',
      '/dev/null',
      '-p',
      project,
      '-f',
      'compose.yaml',
      'up',
      '-d',
      '--wait',
      '--wait-timeout',
      '90',
    ],
    {
      env: {
        ...process.env,
        POLDEN_PUBLIC_URL: cad,
        PLATFORM_URL: home,
        SIM_PUBLIC_URL: sim,
        PCB_PUBLIC_URL: pcb,
        POLDEN_WORKSPACE_ORIGINS: [home, sim, pcb].join(' '),
      },
      stdio: 'inherit',
    },
  )
  for (const type of [chromium, firefox]) {
    const browser = await type.launch(
      type === chromium ? { args: ['--no-proxy-server'] } : { firefoxUserPrefs: { 'network.proxy.type': 0 } },
    )
    try {
      const context = await browser.newContext({ ignoreHTTPSErrors: true })
      const email = 'admin@example.test'
      const pages = []
      const errors = []
      for (const base of [home, sim, pcb]) {
        const page = await context.newPage()
        page.on('pageerror', (e) => errors.push(e.message))
        await page.goto(base)
        pages.push(page)
        await page.locator('#suite-account').filter({ hasText: 'Войти' }).waitFor({ state: 'attached' })
      }
      const [start, lab, board] = pages
      const account = async (page) => {
        await page.bringToFront()
        const opened = context.waitForEvent('page')
        await page.locator('#suite-account').click()
        const session = await opened
        await session.bringToFront()
        await session.waitForURL(cad + '/session.html')
        return session
      }
      const session = await account(start)
      await session.fill('#email', email)
      await session.fill('#password', 'administrator test password')
      await session.click('form button')
      await session.locator('#identity').filter({ hasText: email }).waitFor()
      for (const page of pages) {
        await page.bringToFront()
        await page.locator('#suite-account').filter({ hasText: email }).waitFor({ state: 'attached' })
        assert.equal((await context.cookies(page.url())).length, 0)
      }
      const guest = await browser.newPage({ ignoreHTTPSErrors: true })
      await guest.goto(home)
      await guest.locator('#suite-account').filter({ hasText: 'Войти' }).waitFor()
      await guest.close()
      const exit = await account(board)
      await exit.click('#logout')
      await exit.locator('form').waitFor()
      assert.equal((await context.request.get(cad + '/api/v1/folders')).status(), 401)
      for (const page of [start, lab, board]) {
        await page.bringToFront()
        await page.locator('#suite-account').filter({ hasText: 'Войти' }).waitFor({ state: 'attached' })
      }
      assert.deepEqual(errors, [])
      console.log(type.name(), 'HTTPS login, four origins, independent guest, logout and session revocation')
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
