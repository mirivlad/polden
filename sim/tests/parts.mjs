import { chromium, firefox } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
for (const type of [chromium, firefox]) {
  const browser = await type.launch()
  let page
  const errors = []
  async function fresh() {
    page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
    page.setDefaultTimeout(6500)
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('dialog', (d) => d.accept())
    await page.goto(process.env.SIM_URL)
    await page.waitForSelector('#projects[open]')
  }
  const click = (id) => page.click('#' + id)
  const fill = (id, value) => page.fill('#' + id, value)
  const info = async () => {
    await click('filemenu summary')
    await click('info')
  }
  const saved = async (id = 'download') => {
    const got = page.waitForEvent('download')
    await click(id)
    return readFile(await (await got).path())
  }
  const file = (name, buffer) => ({ name, mimeType: 'application/json', buffer })
  const connect = async (a, b) => {
    await click('terminals')
    for (const key of [a, b]) {
      await page.selectOption('#terminal', key)
      await click('apply')
    }
  }
  const running = () =>
    page.waitForFunction(() => document.querySelector('.tty-line')?.textContent.includes('POLDEN'))
  const shot = async (name) => {
    if (process.env.PART_SCREEN && type === chromium)
      await page.screenshot({ path: process.env.PART_SCREEN + name + '.png' })
  }
  try {
    await fresh()
    const switching = await page.evaluate(async () => {
      const { blank } = await import('/project.js')
      const { binding, roles } = await import('/parts.js')
      const { simulate } = await import('/run.js')
      const out = []
      for (const kind of ['diode', 'npn', 'pnp', 'nmos', 'pmos']) {
        const positive = kind === 'pnp' || kind === 'pmos'
        const mos = kind.endsWith('mos')
        const params = mos
          ? { Vto: positive ? -1 : 1, Kp: 0.02 }
          : kind === 'diode'
            ? { Is: 1e-14, N: 1 }
            : { Is: 1e-14, Bf: 100 }
        const pins = roles[kind].map((label, i) => ({ label, number: i + 1, direction: 'passive' }))
        const part = {
          format: 'polden.part/1',
          marking: 'Bench',
          manufacturer: 'test',
          purpose: 'test',
          license: 'test',
          source: 'test',
          revision: '1',
          package: { name: 'test', pins },
          sections: [
            {
              name: '1',
              graphics: [],
              pins: pins.map((pin) => ({ number: pin.number, x: 20 * pin.number, y: 0 })),
            },
          ],
          ratings: { conditions: '' },
          behavior: {
            kind,
            parameters: params,
            ports: Object.fromEntries(pins.map((pin) => [pin.label, pin.number])),
          },
        }
        const p = blank()
        function add(id, model, params = {}) {
          const c = { id, model, params, x: 0, y: 0, turn: 0 }
          p.components.push(c)
          return c
        }
        const wire = (a, b) => p.wires.push({ id: 'W' + p.wires.length, a, b, bends: [] })
        Object.assign(add('U1', binding[kind]), { part, offsets: [{ x: 0, y: 0 }] })
        add('V1', 'V', { value: 5 })
        add('G1', 'G')
        add('R1', 'R', { value: 1000 })
        const supply = positive ? 'V1.n' : 'V1.p'
        const common = positive ? 'V1.p' : 'V1.n'
        wire('V1.n', 'G1.g')
        wire('R1.a', supply)
        wire('R1.b', 'U1.' + roles[kind][0])
        wire(common, 'U1.' + roles[kind].at(-1))
        if (kind !== 'diode') {
          add('R2', 'R', { value: 10000 })
          wire('R2.a', supply)
          wire('R2.b', 'U1.' + roles[kind][1])
        }
        p.probes.push({ id: 'A', at: 'R1.b', quantity: 'V', reference: null })
        const data = await simulate(p, 1, new AbortController().signal)
        out.push(data.lines[0].values[0])
      }
      return out
    })
    console.log(type.name(), 'diode NPN PNP NMOS PMOS', switching)
    assert(switching[0] > 0.6 && switching[0] < 0.8)
    assert(switching[1] < 0.3 && switching[2] > 4.7 && switching[3] < 0.3 && switching[4] > 4.7)
    const bench = await page.evaluate(async () => {
      const { blank } = await import('/project.js')
      const { stockParts, offsets } = await import('/parts.js')
      const { simulate } = await import('/run.js')
      const results = []
      for (const part of stockParts.filter((p) => p.behavior.kind === 'nand2x4')) {
        const p = blank()
        p.experiments[0] = { mode: 'tran', step: 1e-8, stop: 0.00001, start: 0, source: null }
        function add(id, model, params = {}) {
          const c = { id, model, params, x: 0, y: 0, turn: 0 }
          p.components.push(c)
          return c
        }
        const wire = (a, b) => p.wires.push({ id: 'W' + p.wires.length, a, b, bends: [] })
        Object.assign(add('DD1', 'NAND4'), { part, offsets: offsets(part) })
        add('V1', 'V', { value: 5 })
        add('G1', 'G')
        add('IN1', 'IN', { level: 1 })
        add('IN2', 'IN', { level: 0 })
        wire('V1.p', 'DD1.vcc')
        wire('V1.n', 'DD1.gnd')
        wire('V1.n', 'G1.g')
        for (let i = 1; i <= 4; i++) {
          wire('IN1.d', 'DD1.a' + i)
          wire(i % 2 ? 'IN1.d' : 'IN2.d', 'DD1.b' + i)
          p.probes.push({ id: 'P' + i, at: 'DD1.y' + i, quantity: 'logic', reference: null })
        }
        const data = await simulate(p, 1, new AbortController().signal)
        const high = p.components.find((c) => c.id === 'IN1')
        high.model = 'CLK'
        high.params = { frequency: 1e6, start: 1e-7 }
        const toggled = await simulate(p, 2, new AbortController().signal)
        const edges = (name) =>
          toggled.events.find((e) => e.name === name).points.filter((e) => e.step >= 1e-7)
        const [rise, fall] = edges('DD1.a1')
        const [low, up] = edges('DD1.y1')
        results.push({
          levels: data.lines.map((l) => l.values.at(-1)),
          delays: [Math.round((low.step - rise.step) * 1e9), Math.round((up.step - fall.step) * 1e9)],
        })
      }
      return results
    })
    assert.deepEqual(
      bench.map((b) => b.delays),
      [
        [8, 12],
        [8, 11],
        [15, 22],
        [20, 20],
      ],
    )
    assert.deepEqual(
      bench.map((b) => b.levels),
      [
        [0, 1, 0, 1],
        [0, 1, 0, 1],
        [0, 1, 0, 1],
        [0, 1, 0, 1],
      ],
    )
    await click('create')
    await info()
    await page.fill('textarea[name=startup]', 'test')
    await page.keyboard.press('Escape')
    assert.equal(JSON.parse(await saved()).schemaVersion, 1)
    await info()
    await page.fill('textarea[name=description]', '<svg onload=alert(1)>')
    await page.fill('textarea[name=startup]', 'Проверить питание')
    for (const key of ['assembly', 'operation', 'verification'])
      await page.fill('textarea[name=' + key + ']', key)
    await click('passport button')
    assert.equal(await page.locator('#instructions svg').count(), 0)
    await click('undo')
    assert.equal(await page.locator('#instructions').isVisible(), false)
    await click('redo')
    await click('part-open')
    await fill('part-query', 'kr1533la3')
    assert.equal(await page.locator('#part-list button').count(), 1)
    await fill('part-query', '')
    await fill('part-ns', '12')
    await fill('part-in', '8')
    await fill('part-out', '4')
    assert.equal(await page.locator('#part-list button').count(), 2)
    await fill('part-v', '3')
    assert.equal(await page.locator('#part-list button').count(), 0)
    for (const f of ['v', 'ns', 'in', 'out']) await fill('part-' + f, '')
    await page.locator('#part-list button').filter({ hasText: 'AT27C256R-45PU' }).click()
    await click('part-compare')
    await page.locator('#part-list button').filter({ hasText: 'AT28C256-15PU' }).click()
    await shot('catalog')
    assert.match(await page.textContent('#part-note'), /Различаются/)
    assert.match(await page.textContent('#part-detail'), /VPP/)
    await click('part-compare')
    await click('part-copy')
    await page.locator('#part-fields input').first().fill('Моя память')
    await page.selectOption('#part-tool', 'line')
    await page.click('#part-canvas', { position: { x: 50, y: 45 } })
    await page.click('#part-canvas', { position: { x: 120, y: 75 } })
    await shot('editor')
    await click('part-save')
    const own = await saved('part-export')
    assert.equal(JSON.parse(own).sections[0].graphics.length, 3)
    await click('part-close')
    await click('toggle')
    const box = await page.locator('#sheet').boundingBox()
    const place = (x, y) => page.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2 + y)
    for (const [model, x, y] of [
      ['V', -460, -260],
      ['Z80', -380, -100],
      ['DEC', -100, -100],
      ['TAP', 120, -30],
      ['TTY', -200, 190],
      ['KEY', -460, 160],
    ]) {
      await page.click('[data-model=' + model + ']')
      await place(x, y)
    }
    for (const [name, y] of [
      ['Моя память', -180],
      ['AS6C62256', 200],
    ]) {
      await click('part-open')
      await fill('part-query', name)
      await click('part-place')
      await place(440, y)
    }
    await click('z-buses')
    await click('erc')
    assert.match(await page.textContent('#issues'), /питания/)
    for (const pair of [
      ['V1.p', 'CPU1.vcc'],
      ['V1.n', 'CPU1.gnd'],
      ['KEY1.int', 'CPU1.int'],
      ['DEC1.y0', 'ROM1.cs'],
      ['DEC1.y1', 'RAM1.cs'],
      ['V1.p', 'ROM1.vcc'],
      ['V1.p', 'ROM1.we'],
      ['V1.p', 'RAM1.vcc'],
      ['V1.n', 'ROM1.gnd'],
      ['V1.n', 'RAM1.gnd'],
    ])
      await connect(...pair)
    await page.click('[data-id=ROM1] .chip')
    assert.match(await page.textContent('#settings'), /BIN/)
    const monitor = JSON.parse(await readFile('dist/Examples/z80.psim')).resources[0]
    await page.setInputFiles('#rom-file', file('my.bin', Buffer.from(monitor.data, 'base64')))
    await page.waitForFunction(() => document.querySelector('#settings').textContent.includes('загружен'))
    await click('fit')
    await click('erc')
    assert.doesNotMatch(await page.textContent('#issues'), /Ошибка/)
    await shot('computer')
    await click('power')
    await running()
    await click('leave')
    const copy = await saved()
    assert.equal(JSON.parse(copy).schemaVersion, 8)
    await page.close()
    await fresh()
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    await page.setInputFiles('#file', file('parts.psim', copy))
    await page.waitForSelector('[data-id=ROM1]')
    assert.match(await page.textContent('#instructions'), /Проверить питание/)
    await click('power')
    await running()
    await page.click('[data-id=KEY1]')
    await page.keyboard.type('+')
    await page.waitForFunction(() => document.querySelector('#z-memory').textContent.includes('8000  01 2B'))
    await click('leave')
    await click('part-open')
    await page.selectOption('#part-origin', { label: 'Личная' })
    assert.equal(await page.locator('#part-list button').count(), 0)
    await page.setInputFiles('#part-json', file('part.json', own))
    await page.waitForSelector('#part-list button')
    assert.deepEqual(JSON.parse(await saved('part-export')), JSON.parse(own))
    await click('part-close')
    await click('filemenu summary')
    await click('new')
    await click('part-open')
    await fill('part-query', '1533')
    await page.press('#part-place', 'Enter')
    const gate = page.locator('[data-unit="0"] .chip').first()
    const old = await gate.boundingBox()
    await page.mouse.move(old.x + 18, old.y + 20)
    await page.mouse.down()
    await page.mouse.move(old.x - 122, old.y - 80)
    await page.mouse.up()
    const data = JSON.parse(await saved())
    assert.equal(data.components.length, 1)
    await info()
    await click('bom summary')
    assert.equal(await page.locator('#bom tbody tr').count(), 1)
    assert.match(await page.textContent('#bom tbody'), /DD1КР1533ЛА3/)
    await page.keyboard.press('Escape')
    assert.deepEqual(data.components[0].offsets[0], { x: -140, y: -100 })
    assert.deepEqual(data.components[0].offsets[1], { x: 220, y: 0 })
    await click('part-open')
    await click('part-new')
    await page.getByLabel('Маркировка', { exact: true }).fill('Свой резистор')
    await page.getByLabel('Назначение', { exact: true }).fill('Нагрузка')
    await page.getByRole('combobox', { name: 'Функция' }).selectOption('resistor')
    const canvas = await page.locator('#part-canvas').boundingBox()
    const draw = (x, y) =>
      page.mouse.click(
        canvas.x + (canvas.width * (320 + x)) / 640,
        canvas.y + (canvas.height * (180 + y)) / 360,
      )
    await draw(-80, 0)
    await draw(80, 0)
    await page.getByLabel('Роль · 1', { exact: true }).selectOption('a')
    await page.getByLabel('Роль · 2', { exact: true }).selectOption('b')
    await page.selectOption('#part-tool', 'rect')
    await draw(-60, -20)
    await draw(60, 20)
    await click('part-save')
    await page.press('#part-place', 'Enter')
    const custom = JSON.parse(await saved()).components.find((c) => c.model === 'R')
    assert.deepEqual(custom.part.behavior.ports, { a: 1, b: 2 })
    assert.equal(custom.part.sections[0].graphics.length, 1)
    // Fit the symbol drawn above to the lower arm of a portable divider.
    const divider = await page.evaluate(async ({ bytes, custom }) => {
      const { open, serialize } = await import('/project.js')
      const p = await open(new Uint8Array(bytes))
      const arm = p.components.find((c) => c.id === 'R2')
      Object.assign(arm, { part: custom.part, offsets: custom.offsets })
      return serialize(p)
    }, { bytes: Array.from(await readFile('Examples/divider.psim')), custom })
    await page.close()
    await fresh()
    await click('offline')
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload()
    await page.setInputFiles('#file', file('custom.psim', Buffer.from(divider)))
    await page.waitForSelector('[data-id=R2]')
    await click('run')
    await page.waitForFunction(() => document.querySelector('#values strong')?.textContent === '2,5 В')
    const measured = await page.evaluate(async bytes => {
      const { open, check } = await import('/project.js')
      const { simulate } = await import('/run.js')
      const p = await open(new Uint8Array(bytes))
      const arm = p.components.find((c) => c.id === 'R2')
      const broken = structuredClone(p)
      broken.components.find((c) => c.id === 'R2').part.sections[0].pins[1].number = 3
      let rejected = ''
      try {
        check(broken)
      } catch (error) {
        rejected = error.message
      }
      arm.params.value = 100
      const data = await simulate(p, 1, new AbortController().signal)
      return [arm.part.marking, data.lines[0].values[0], rejected]
    }, Array.from(await saved()))
    assert.match(measured[2], /вывод №3/)
    assert.equal(measured[0], 'Свой резистор')
    assert(Math.abs(measured[1] - 5 / 11) < 1e-5)
    await click('choose')
    await page.click('[data-example="z80-memory.psim"]')
    await page.waitForSelector('[data-id=ROM1]')
    assert.doesNotMatch(await page.textContent('#settings'), /загрузите BIN/)
    await click('power')
    await running()
    await shot('running')
    await click('leave')
    assert.deepEqual(errors, [])
    console.log(
      type.name(),
      'passport, catalog, comparison, designer, EEPROM bus, SRAM, user BIN, clean offline IRQ, JSON and sections OK',
    )
  } catch (e) {
    console.error(await page.textContent('#status'), await page.textContent('#issues'), errors)
    await shot('error')
    throw e
  } finally {
    await browser.close()
  }
}
