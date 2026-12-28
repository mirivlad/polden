import { independent, display, number } from './catalog'
import { statistics, nearest, csv, edges, envelope, passband, type Data } from './measure'
import type { Project } from './project'
const canvas = document.querySelector('canvas')!,
  ctx = canvas.getContext('2d')!
const text = (id: string) => document.getElementById(id)!
const field = (id: string) => text(id) as HTMLSelectElement
let data: Data | undefined
let start = 0,
  end = 0,
  from = 0,
  to = 0
let unit = '',
  log = false
let cursor: 'a' | 'b' = 'a'
const transform = (n: number) => (log ? Math.log10(n) : n)
function locationAt(f: number) {
  const x = data!.x
  const l = transform(x[from]),
    h = transform(x[to])
  const v = l + Math.min(1, Math.max(0, f)) * (h - l)
  return log ? 10 ** v : v
}
function sample(v: number, u: string) {
  return u === 'лог.' ? (v === 0.5 ? 'U' : String(v)) : display(+v.toPrecision(5), u)
}
export function initScope(refresh: () => void, download: (text: string, name: string) => void) {
  const dialog = text('bandwidth') as HTMLDialogElement
  const frequency = text('frequency') as HTMLInputElement
  function response() {
    const body = dialog.querySelector('tbody')!
    body.replaceChildren()
    if (!data) return
    const { x, lines } = data
    const hz = number(frequency.value, 'Гц')
    const note = text('band-note')
    const last = x[x.length - 1]
    // DEC sweeps can finish a few ulps short of the requested endpoint.
    if (!(hz >= x[0] * (1 - 1e-9) && hz <= last * (1 + 1e-9))) {
      note.textContent = 'Задайте частоту от ' + sample(x[0], 'Гц') + ' до ' + sample(last, 'Гц')
      return
    }
    const index = nearest(x, hz)
    note.textContent = 'Ближайший отсчёт · ' + sample(x[index], 'Гц')
    const boundary = (f?: number) => (f === undefined ? '—' : sample(f, 'Гц'))
    for (const { id, values, unit } of lines) {
      const { low, high } = passband(x, values, index)
      const row = body.insertRow()
      for (const value of [id, sample(values[index], unit), boundary(low), boundary(high)])
        row.insertCell().textContent = value
    }
  }
  frequency.oninput = response
  text('response').onclick = () => {
    if (!data) return
    frequency.value = display(locationAt(0.5), 'Гц')
    response()
    dialog.showModal()
    frequency.select()
  }
  canvas.onpointerdown = (e) => {
    if (!data || from === to) return
    const i = nearest(data.x, locationAt((e.offsetX - 60) / (canvas.clientWidth - 90)))
    if (cursor === 'a') {
      start = i
      cursor = 'b'
    } else {
      end = i
      cursor = 'a'
    }
    refresh()
  }
  canvas.onkeydown = (e) => {
    if (!data || from === to) return
    const page = Math.max(1, Math.round((to - from) / 10))
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      PageDown: -page,
      PageUp: page,
      Home: from - to,
      End: to - from,
    }
    const delta = steps[e.key]
    if (delta === undefined) return
    e.preventDefault()
    const move = (n: number) => Math.max(from, Math.min(to, n + delta))
    if (e.shiftKey) start = move(start)
    else end = move(end)
    refresh()
  }
  text('zoom').onclick = () => {
    if (start !== end) {
      from = Math.min(start, end)
      to = Math.max(start, end)
      refresh()
    }
  }
  text('all').onclick = () => {
    if (data) {
      from = start = 0
      to = end = data.x.length - 1
      cursor = 'a'
      refresh()
    }
  }
  text('csv').onclick = () => {
    if (data) download(csv(data, unit), 'traces.csv')
  }
  text('events').onclick = () => {
    if (data) download(JSON.stringify(data.events), 'events.json')
  }
  text('trigger').onclick = () => {
    if (!data) return
    const line = data.lines.find((l) => l.id === 'A') ?? data.lines[0]
    const y = line.values,
      min = y.reduce((a, b) => Math.min(a, b)),
      max = y.reduce((a, b) => Math.max(a, b))
    const rising = edges(data.x, y, (min + max) / 2)
    if (!rising.length) {
      text('delta').textContent = 'Нет восходящего фронта'
      return
    }
    from = start = rising.at(-2) ?? rising[0]
    to = end = rising.length > 1 ? rising.at(-1)! : data.x.length - 1
    if (to === from) from = 0
    refresh()
  }
  text('reading').onchange = refresh
  text('table').onclick = () => {
    if (!data) return
    const dialog = text('samples') as HTMLDialogElement
    const list = dialog.querySelector('tbody')!
    list.replaceChildren()
    const header = dialog.querySelector('thead')!.insertRow()
    dialog.querySelector('thead')!.replaceChildren(header)
    const axis = unit === 'с' ? 'Время' : unit === 'Гц' ? 'Частота' : 'Развёртка'
    for (const name of [axis, ...data.lines.map((l) => 'Канал ' + l.id)]) {
      const th = document.createElement('th')
      th.scope = 'col'
      th.textContent = name
      header.append(th)
    }
    for (let i = Math.min(start, end); i <= Math.max(start, end) && list.rows.length < 200; i++) {
      const row = list.insertRow()
      const cell = (value: number, unit: string) => {
        const td = row.insertCell()
        td.textContent = sample(value, unit)
        td.title = unit === 'лог.' ? td.textContent : value + ' ' + unit
      }
      cell(data.x[i], unit)
      for (const line of data.lines) cell(line.values[i], line.unit)
    }
    dialog.showModal()
  }
}
export function scope(next: Data | undefined, p: Project, highlight: (pin: string) => void) {
  if (data !== next) {
    data = next
    from = start = 0
    to = end = (data?.x.length ?? 1) - 1
    cursor = 'a'
  }
  const mode = p.experiments[0].mode
  log = mode === 'ac'
  unit = log
    ? 'Гц'
    : mode === 'tran'
      ? 'с'
      : mode === 'dc' && p.components.find((c) => c.id === p.experiments[0].source)?.model.startsWith('I')
        ? 'А'
        : 'В'
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  canvas.width = w * devicePixelRatio
  canvas.height = h * devicePixelRatio
  ctx.scale(devicePixelRatio, devicePixelRatio)
  ctx.font = '12px system-ui'
  ctx.fillStyle = '#bad0df'
  const values = text('values')
  values.replaceChildren()
  field('trigger').hidden = log
  field('response').hidden = !log
  for (const key of ['zoom', 'all', 'trigger', 'response', 'table', 'csv', 'events', 'reading'])
    field(key).disabled = !data
  text('delta').textContent = ''
  canvas.tabIndex = data && from !== to ? 0 : -1
  canvas.setAttribute('aria-disabled', String(canvas.tabIndex < 0))
  canvas.setAttribute('aria-valuemin', String(from))
  canvas.setAttribute('aria-valuemax', String(to))
  canvas.setAttribute('aria-valuenow', String(end))
  if (!data) {
    canvas.removeAttribute('aria-valuetext')
    ctx.fillText('Нажмите «Расчёт», чтобы получить измерения', 25, 38)
    values.textContent = p.probes.map((q) => q.id + ' · ' + q.at).join('     ') || 'Щупы не установлены'
    return
  }
  const { x, lines, events } = data
  const channelValues = lines.map((l) => 'Канал ' + l.id + ' ' + sample(l.values[end], l.unit))
  canvas.setAttribute(
    'aria-valuetext',
    [
      'Первый курсор ' + sample(x[start], unit),
      'Второй курсор ' + sample(x[end], unit),
      ...channelValues,
    ].join('. '),
  )
  field('events').hidden = !events.length
  if (log) {
    const source = p.experiments[0].source
    const input = p.components.find((c) => (source ? c.id === source : independent(c.model)))
    if (input)
      text('band-source').textContent =
        'Сигнал AC · ' + input.id + ' · амплитуда 1 ' + (input.model.startsWith('I') ? 'А' : 'В')
  }
  field('trigger').disabled = mode !== 'tran'
  const a = Math.min(start, end),
    b = Math.max(start, end)
  const dt = x[b] - x[a]
  const A = lines.find((l) => l.id === 'A') ?? lines[0]
  if (x.length > 1)
    text('delta').textContent =
      'Δ ' +
      sample(dt, unit) +
      (mode === 'tran' && dt ? ' · 1/Δt ' + sample(1 / dt, 'Гц') : '') +
      (A.unit !== 'лог.' ? ' · Δ' + A.id + ' ' + sample(A.values[b] - A.values[a], A.unit) : '')
  const left = transform(x[from]),
    span = transform(x[to]) - left || 1
  const px = (v: number) => 60 + ((transform(v) - left) / span) * (w - 90)
  const analog = lines.filter((l) => l.unit !== 'лог.')
  const room = analog.length ? h * 0.45 : h - 29
  const digital = events.slice(0, Math.max(1, Math.floor(room / 16)))
  const spacing = Math.min(24, room / Math.max(1, digital.length))
  const bottom = h - 25 - digital.length * spacing
  ctx.strokeStyle = '#2d485b'
  for (let i = 0; i <= 10; i++) {
    const xPos = 60 + (i / 10) * (w - 90)
    ctx.beginPath()
    ctx.moveTo(xPos, 10)
    ctx.lineTo(xPos, h - 24)
    ctx.stroke()
    if (i % 2 === 0 && x.length > 1)
      ctx.fillText(sample(+locationAt(i / 10).toPrecision(3), unit), xPos - 18, h - 7)
  }
  for (const l of lines) {
    const div = document.createElement('button')
    div.className = l.id
    const probe = p.probes.find((q) => q.id === l.id)!
    div.onclick = () => highlight(probe.at)
    div.title = 'Подсветить цепь на схеме'
    div.textContent = l.id + ' · ' + probe.at + (probe.reference ? ' − ' + probe.reference : '')
    const strong = document.createElement('strong')
    const metric = field('reading').value
    const stats = statistics(x, l.values, a, b)
    const value =
      l.unit === 'лог.' || metric === 'point' ? l.values[end] : metric === 'rms' ? stats.rms : stats.mean
    strong.textContent = sample(value, l.unit)
    div.append(strong)
    values.append(div)
  }
  const axes = [...new Set(analog.map((l) => l.unit))]
  for (const [index, u] of axes.entries()) {
    const traces = analog.filter((l) => l.unit === u)
    let lo = 0,
      hi = 0
    for (const l of traces)
      for (let i = from; i <= to; i++) {
        const y = l.values[i]
        lo = Math.min(lo, y)
        hi = Math.max(hi, y)
      }
    if (hi === lo) hi = lo + 1
    const py = (v: number) => 14 + ((hi - v) / (hi - lo)) * (bottom - 21)
    ctx.setLineDash([])
    ctx.lineWidth = 1
    ctx.strokeStyle = '#2d485b'
    for (let j = 0; j <= 4; j++) {
      const y = lo + (j * (hi - lo)) / 4
      ctx.fillStyle = '#bad0df'
      if (!index) {
        ctx.beginPath()
        ctx.moveTo(60, py(y))
        ctx.lineTo(w - 30, py(y))
        ctx.stroke()
      }
      if (bottom > 96 || j % 2 === 0)
        ctx.fillText(sample(+y.toPrecision(3), u), index ? w - 58 : 4, py(y) + 4)
    }
    for (const l of traces) {
      ctx.strokeStyle = l.id === 'A' ? '#43e4c4' : '#ffb35a'
      ctx.lineWidth = 2
      ctx.setLineDash(l.id === 'A' ? [] : [7, 4])
      ctx.beginPath()
      ctx.moveTo(60, py(l.values[from]))
      for (const i of envelope(x, l.values, from, to, px)) ctx.lineTo(px(x[i]), py(l.values[i]))
      ctx.lineTo(w - 30, py(l.values[to]))
      ctx.stroke()
    }
  }
  ctx.setLineDash([])
  ctx.lineWidth = 1.5
  digital.forEach(({ name, points }, i) => {
    const base = bottom + i * spacing
    ctx.fillStyle = '#cedbe7'
    ctx.fillText(name, 5, base + spacing * 0.75, 52)
    for (let j = 0; j < points.length; j++) {
      const event = points[j],
        v = event.value[0]
      const left = Math.max(x[from], event.step),
        right = Math.min(x[to], points[j + 1]?.step ?? x[to])
      if (right < left) continue
      const top = base + 2,
        low = base + spacing - 3,
        y = v === '1' ? top : v === '0' ? low : (top + low) / 2
      ctx.strokeStyle = v === 'U' ? '#ffbf57' : '#97ccff'
      ctx.beginPath()
      ctx.moveTo(px(left), y)
      ctx.lineTo(px(right), y)
      if (right < x[to]) {
        ctx.moveTo(px(right), low)
        ctx.lineTo(px(right), top)
      }
      ctx.stroke()
      if (v === 'U') ctx.fillText('U', px(left) + 2, low)
    }
  })
  if (x.length > 1)
    for (const i of [start, end]) {
      ctx.strokeStyle = '#d3e4eea0'
      ctx.beginPath()
      ctx.moveTo(px(x[i]), 6)
      ctx.lineTo(px(x[i]), h - 24)
      ctx.stroke()
    }
}
