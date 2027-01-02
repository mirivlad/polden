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
const split = process.argv[3] === 'platform'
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
  const port = [
    process.env.PLATFORM_PORT,
    process.env.POLDEN_PORT,
    process.env.SIM_PORT,
    process.env.PCB_PORT,
  ][names.indexOf(host.split(':')[0])]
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
const owner = split ? home : cad

async function checkProjects(context, email, name) {
  const page = await context.newPage()
  await page.goto(cad + '/session.html')
  await page.waitForURL(home + '/session.html')
  await page.goto(cad)
  assert(await page.locator('#launcher').isHidden())
  await page.locator('#account-name').filter({ hasText: email }).waitFor({ state: 'attached' })
  assert.equal((await context.cookies(cad)).length, 0)
  assert.equal((await (await context.request.get(cad + '/api/v1/status')).json()).projects, false)
  const result = await page.evaluate(async (name) => {
    const { projectRequest } = await import('/project-api.js')
    const post = async (path, value, headers = {}) => {
      const response = await projectRequest(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(value),
      })
      if (!response.ok) throw Error(path + ' ' + response.status)
      return response.json()
    }
    const folder = await post('folders', { name })
    const model = { format: 'freeshape', features: [], name }
    const item = await post('folders/' + folder.id + '/projects?name=Test', model)
    const versions = 'projects/' + item.id + '/versions'
    for (let i = 0; i < 2; i++)
      await post(versions + '?base_revision=1', model, { 'Idempotency-Key': 'offline-retry' })
    return { versions, list: await (await projectRequest(versions)).json() }
  }, name)
  assert.equal(result.list.length, 2)
  assert.equal((await (await context.request.get(home + '/api/v1/' + result.versions + '/2')).json()).name, name)
  await page.close()
  console.log(name, 'CAD project, host-only session, platform version and offline retry OK')
}

async function checkDevices(context, type, errors) {
  const title = (split ? 'Платформа ' : 'Проверка ') + type.name()
  async function tab() {
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(home + '/platform/device.html')
    await page.locator('#storage').waitFor()
    return page
  }
  async function choose(page, locator, files) {
    await page.bringToFront()
    const picker = page.waitForEvent('filechooser')
    await locator.click()
    await (await picker).setFiles(files)
  }
  const firmware = (n) => ({
    name: 'test.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from([0, n, 255]),
  })
  const save = async (page, n) => {
    await page.click('#server-save')
    await page
      .locator('#status')
      .filter({ hasText: 'Версия №' + n + '.' })
      .waitFor()
  }
  const first = await tab()
  await first.fill('#name', title)
  await first.click('#create button')
  await first.fill('#author', 'Ирина')
  const original = readFileSync('sim/tests/v1/divider.psim')
  await choose(first, first.locator('#add'), [
    { name: 'divider.psim', mimeType: 'application/json', buffer: original },
    firmware(1),
  ])
  await first.locator('#history h2').filter({ hasText: 'test.bin' }).waitFor()
  await save(first, 1)
  async function reopen() {
    const page = await tab()
    await page.locator('#devices option').filter({ hasText: title }).waitFor({ state: 'attached' })
    await page.selectOption('#devices', {
      label: await page.locator('#devices option').filter({ hasText: title }).innerText(),
    })
    await page.click('#server-open')
    await page.locator('#documents button').filter({ hasText: 'test.bin' }).click()
    return page
  }
  const other = await reopen()
  await other.fill('#author', 'Борис')
  for (const [page, value] of [
    [first, 2],
    [other, 3],
  ]) {
    await choose(page, page.getByText('Добавить редакцию…'), firmware(value))
    await page.locator('#history section').nth(1).waitFor()
    if (page === first) await save(first, 2)
  }
  await other.click('#server-save')
  await other.locator('#status').filter({ hasText: 'другая версия' }).waitFor()
  await other.click('#server-merge')
  await other.getByText('Конфликт версий').waitFor()
  other.on('dialog', (d) => d.accept())
  await other.getByText('Выбрать основной').first().click()
  await save(other, 3)
  const fresh = await reopen()
  await fresh.getByText('Восстановить').first().waitFor()
  const download = fresh.waitForEvent('download')
  await fresh.click('#save')
  const data = JSON.parse(readFileSync(await (await download).path()))
  assert.equal(data.title, title)
  assert.deepEqual(Buffer.from(data.revisions[0].data, 'base64'), original)
  const versions = data.revisions.slice(1)
  assert.deepEqual(
    versions.map((v) => v.author),
    ['Ирина', 'Борис', 'Ирина', 'Борис'],
  )
  assert.deepEqual(
    versions.map((v) => Buffer.from(v.data, 'base64')[1]),
    [1, 3, 2, 2],
  )
  assert.deepEqual(new Set(versions.at(-1).parents), new Set(versions.slice(1, 3).map((v) => v.id)))
  // The same old v1 schematic is edited from two tabs opened at the same generation.
  await fresh.fill('#author', 'Ирина')
  for (const [page, name] of [
    [fresh, 'Первая'],
    [other, 'Вторая'],
  ]) {
    await page.bringToFront()
    await page.locator('#documents button').filter({ hasText: 'divider.psim' }).click()
    await page.getByText('Открыть в СИМ', { exact: true }).click()
    await page.locator('#apply:enabled').waitFor()
    const editor = page.frameLocator('#editor iframe')
    await editor.locator('#title').fill(name)
    await editor.locator('#title').press('Tab')
    await page.click('#apply')
    await page.locator('#editor').waitFor({ state: 'hidden' })
    assert.equal(
      await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('polden-sim:')).length),
      0,
    )
  }
  await save(fresh, 4)
  await other.click('#server-save')
  await other.locator('#status').filter({ hasText: 'другая версия' }).waitFor()
  await other.click('#server-merge')
  await other.getByText('Конфликт версий').waitFor()
  assert.equal(await other.getByText('Открыть в СИМ', { exact: true }).count(), 0)
  await other.getByText('Выбрать основной').first().click()
  await save(other, 5)
  const merged = other.waitForEvent('download')
  await other.click('#save')
  const history = JSON.parse(readFileSync(await (await merged).path())).revisions.slice(-3)
  assert.deepEqual(
    history.map((r) => JSON.parse(Buffer.from(r.data, 'base64')).title),
    ['Вторая', 'Первая', 'Первая'],
  )
  assert.deepEqual(new Set(history[2].parents), new Set(history.slice(0, 2).map((r) => r.id)))
  await first.close()
  await other.close()
  console.log(type.name(), 'parallel edits, merge, server reopen and offline copy')
  return fresh
}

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
        POLDEN_PUBLIC_URL: owner,
        CAD_PUBLIC_URL: cad,
        PLATFORM_URL: split ? '' : home,
        SIM_PUBLIC_URL: sim,
        PCB_PUBLIC_URL: pcb,
        POLDEN_DEVICE_ORIGINS: split ? '' : home,
        POLDEN_WORKSPACE_ORIGINS: (split ? [sim, pcb] : [home, sim, pcb]).join(' '),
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
        if (await page.locator('#suite-user').count()) {
          await page.locator('#suite-user summary').click()
          await page.locator('.suite-exit').click()
        } else await page.locator('#suite-account').click()
        const session = await opened
        await session.bringToFront()
        await session.waitForURL((url) => url.origin === owner && url.pathname === '/session.html')
        return session
      }
      const session = await account(start)
      await session.fill('#email', email)
      await session.fill('#password', 'administrator test password')
      await session.click('form button')
      await session.locator('#identity').filter({ hasText: email }).waitFor()
      for (const page of pages) {
        await page.bringToFront()
        await page.locator('#suite-user summary').filter({ hasText: email }).waitFor({ state: 'attached' })
        assert.equal((await context.cookies(page.url())).length, page === start && split ? 1 : 0)
      }
      if (split) {
        assert.deepEqual(await session.locator('nav a:visible').evaluateAll((links) => links.map((a) => a.href)),
          [home, cad, sim, pcb].map((url) => url + '/'))
        await start.click('#suite-apps summary')
        assert.equal(await start.locator('[data-suite-tool=cad]').evaluate((a) => a.href), cad + '/')
        await start.keyboard.press('Escape')
        assert(await start.locator('#suite-apps .suite-list').isHidden())
        await checkProjects(context, email, type.name())
        const link = await context.newPage()
        const hash = '#public-project=' + 'a'.repeat(43)
        await link.goto(home + '/' + hash)
        await link.waitForURL(cad + '/' + hash)
        await link.close()
      }
      const guest = await browser.newPage({ ignoreHTTPSErrors: true })
      await guest.goto(home)
      await guest.locator('#suite-account').filter({ hasText: 'Войти' }).waitFor()
      await guest.close()
      if (split && type === firefox)
        execFileSync('docker', ['compose', '--env-file', '/dev/null', '-p', project, 'stop', 'polden'])
      const fresh = await checkDevices(context, type, errors)
      const exit = await account(board)
      await exit.click('#logout')
      await exit.locator('form').waitFor()
      assert.equal((await context.request.get(owner + '/api/v1/folders')).status(), 401)
      for (const page of [start, lab, board, fresh]) {
        await page.bringToFront()
        await page.locator('#suite-account').filter({ hasText: 'Войти' }).waitFor({ state: 'attached' })
      }
      await fresh.locator('#storage').waitFor({ state: 'hidden' })
      await fresh.locator('#project').waitFor({ state: 'hidden' })
      assert.equal(await fresh.locator('#devices option').count(), 0)
      assert.deepEqual(errors, [])
      console.log(type.name(), 'HTTPS login, four origins, independent guest, logout and session revocation')
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
