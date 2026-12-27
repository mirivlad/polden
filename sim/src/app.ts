import { operate } from './live'
import { initVariants } from './variants'
import { initLibrary } from './library'
import { readModel, type Resource } from './resources'
import { initFiles, modelPicker } from './files'
import { simulate } from './run'
import { initScope, scope } from './scope'
import type { Data } from './measure'
import { terminals, split, connect, remove, duplicate, translate } from './editor'
import { checkpoint, detach, drafts } from './drafts'
import { independent, catalog, display, number, params, logic } from './catalog'
import {
  blank,
  blockOf,
  build,
  check,
  open,
  serialize,
  serializeChecked,
  next,
  pinPositions,
  selectMode,
  withVariant,
  fileVersion,
  type Variant,
  Problem,
  maxBytes,
  type Project,
  type Point,
} from './project'
import { example, compile, mixedExample, networks, wiringProblems } from './circuit'
const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
const sheet = document.querySelector<SVGSVGElement>('#sheet')!
let project = example(),
  tool = 'select',
  selected = '',
  start = '',
  revision = 0,
  dirty = false
let group = new Set<string>()
let past: Project[] = [],
  future: Project[] = []
let worker: AbortController | undefined
let highlighted = ''
let result: Data | undefined
const colors = new Map([
  ['A', '#008981'],
  ['B', '#c4670b'],
])
const bounded = (value: number) => Math.max(-10000, Math.min(10000, value))
const snap = (n: number) => Math.round(n / 20) * 20
function status(message: string, error = false) {
  el('status').textContent = message
  el('status').classList.toggle('error', error)
}
function fail(err: unknown) {
  if (err instanceof Problem && err.target) {
    group.clear()
    selected = err.target
    render()
  }
  status(err instanceof Error ? err.message : String(err), true)
}
function showProblems(issues: Problem[]) {
  const panel = el('issues')
  panel.replaceChildren()
  panel.hidden = !issues.length
  if (!issues.length) return
  const heading = document.createElement('h2')
  heading.textContent = 'Проверка схемы · ' + issues.length
  panel.append(heading)
  for (const issue of issues) {
    const button = document.createElement('button')
    button.textContent = issue.message
    button.onclick = () => {
      const c = project.components.find((x) => x.id === issue.target)
      if (c) {
        group.clear()
        selected = c.id
        project.view = { ...project.view, x: c.x, y: c.y }
        choose('select')
        sheet.focus()
      } else if (issue.code === 'probe') {
        choose('A')
        el('terminals').focus()
      } else {
        el('search').focus()
      }
    }
    panel.append(button)
  }
  panel.scrollIntoView({ block: 'nearest' })
  status('Проверьте схему · ' + issues.length + ' замечаний', true)
  panel.querySelector('button')?.focus()
}
function stop() {
  worker?.abort()
  worker = undefined
  field('variants').disabled = false
  el('run').textContent = '▶ Пуск'
}
function change(p: Project, record = true) {
  stop()
  result = undefined
  showProblems([])
  revision++
  dirty = true
  project = p
  start = ''
  highlighted = ''
  bends = []
  gesture = undefined
  if (record)
    try {
      checkpoint(project)
      status('Черновик сохранён · «Пуск» для пересчёта')
    } catch {
      status('Черновик не сохранён. Скачайте проект на диск.', true)
    }
  render()
}
// Resources are immutable. Avoid copying binary strings on every move and undo step.
function cloneProject() {
  const { resources, ...circuit } = project
  return { ...structuredClone(circuit), resources: [...resources] }
}
function edit(action: (p: Project) => void) {
  try {
    const copy = cloneProject()
    action(copy)
    const p = check(copy)
    if (serializeChecked(p) === serializeChecked(project)) return
    past.push(project)
    if (past.length > 64) past.shift()
    future = []
    change(p)
  } catch (err) {
    fail(err)
  }
}
function replace(p: Project) {
  if (dirty && !confirm('Заменить текущий проект? Сначала скачайте файл, если хотите сохранить изменения.'))
    return
  detach()
  group.clear()
  past = []
  future = []
  selected = ''
  tool = 'select'
  change(p, false)
  dirty = false
  status('Проект открыт')
}
function download(text: BlobPart, name: string) {
  const url = URL.createObjectURL(new Blob([text]))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function save() {
  try {
    download(serialize(project), project.title + '.psim')
    status('Запрошено скачивание проекта')
    dirty = false
  } catch (e) {
    fail(e)
  }
}
async function run(variant?: Variant) {
  if (worker) {
    stop()
    status('Расчёт остановлен')
    return
  }
  const issues = wiringProblems(project)
  showProblems(issues)
  if (issues.length) return
  const updateModels = JSON.stringify(project.models) !== JSON.stringify(build)
  if (updateModels && !confirm('Версии движка или моделей отличаются. Повторить расчёт с текущей сборкой?'))
    return
  const job = (worker = new AbortController())
  result = undefined
  draw()
  field('variants').disabled = true
  el('run').textContent = '■ Стоп'
  status('Выполняется расчёт…')
  try {
    const snapshot = variant ? withVariant(project, variant) : project
    const data = await simulate(snapshot, revision, job.signal)
    if (job !== worker) return
    if (updateModels) {
      edit((p) => (p.models = { ...build }))
    }
    el('variant-result').textContent = variant ? 'Вариант · ' + variant.name : ''
    el('variant-result').hidden = !variant
    result = data
    status('Готово · ' + data.x.length + ' отсч.')
    draw()
  } catch (err) {
    if (job === worker) fail(err)
  } finally {
    if (worker === job) stop()
  }
}
function draw() {
  if (!result) el('variant-result').hidden = true
  el('hint').hidden =
    document.body.classList.contains('operating') || (!!result && tool === 'select' && !start)
  scope(result, project, highlight)
}
initScope(draw, download)
initVariants(() => project, edit, run)
initFiles(() => project, edit, download)
let pendingModel: Resource | undefined
initLibrary(
  () => project,
  ids,
  edit,
  (r, keyboard) => {
    pendingModel = r
    choose('add:library')
    if (keyboard) place({ x: snap(project.view.x), y: snap(project.view.y) })
    sheet.focus()
  },
  download,
)
function highlight(pin: string) {
  highlighted = highlighted === pin ? '' : pin
  paint()
}
function point(e: MouseEvent) {
  const r = sheet.getBoundingClientRect(),
    v = project.view
  return {
    x: snap((e.clientX - r.left - r.width / 2) / v.zoom + v.x),
    y: snap((e.clientY - r.top - r.height / 2) / v.zoom + v.y),
  }
}
const applied = new Map<string, string>()
function indicators() {
  if (!document.body.classList.contains('operating') || !result) return
  for (const [id, value] of applied) {
    const label = sheet.querySelector('[data-id="' + id + '"] .nominal')
    if (label) label.textContent = value
  }
  if (!result.events.length) return
  const nets = networks(project)
  const levels = new Map(result.events.map((e) => [nets.get(e.name), e.points.at(-1)?.value[0]]))
  for (const label of sheet.querySelectorAll<SVGTextElement>('[data-level]')) {
    const value = levels.get(nets.get(label.dataset.level!))
    if (value) {
      label.textContent = value
      label.closest('.component')?.classList.toggle('high', value === '1')
    }
  }
}
function paint(source = project) {
  const { components, wires, probes } = source
  const view = document.body.classList.contains('operating') ? fittedView() : source.view
  const width = sheet.clientWidth / view.zoom,
    height = sheet.clientHeight / view.zoom
  sheet.setAttribute('viewBox', [view.x - width / 2, view.y - height / 2, width, height].join(' '))
  const pins = terminals(source)
  const lookup = new Map(pins.map((pin) => [pin.key, pin]))
  const at = (key: string) => lookup.get(key)!
  const nets = highlighted ? networks(source) : null
  const active = (key: string) => nets && nets.get(key) === nets.get(highlighted)
  const selection = ids()
  const parts = components
    .map((c) => {
      if (c.model === 'X') {
        const block = blockOf(source, c)
        const height = Math.ceil(block.pins.length / 2) * 40
        const legs = pinPositions({ ...c, turn: 0, x: 0, y: 0 }, source)
          .map(({ x, y }, i) => {
            const label = block.pins[i]
            return `<path d="M${x} ${y}h${x < 0 ? 14 : -14}" stroke="currentColor"/><text x="${x < 0 ? -41 : 41}" y="${y + 4}" text-anchor="${x < 0 ? 'start' : 'end'}" ${label.length > 4 ? 'textLength="37" lengthAdjust="spacingAndGlyphs"' : ''}>${label}</text>`
          })
          .join('')
        return `<g data-id="${c.id}" class="component ${selection.has(c.id) ? 'selected' : ''}" transform="translate(${c.x} ${c.y})"><g transform="rotate(${90 * c.turn})"><rect x="-46" y="${-height / 2}" width="92" height="${height}" rx="5" stroke="currentColor" fill="${selection.has(c.id) ? '#d3eeea' : 'white'}"/>${legs}</g><text class="name" text-anchor="middle" y="${c.turn % 2 ? -69 : -height / 2 - 9}">${c.id}</text></g>`
      }
      const part = catalog[c.model],
        vertical = c.turn % 2,
        tx = vertical ? 32 : 0,
        gate = logic.includes(c.model),
        indicator = ['BTN', 'IN', 'OUT'].includes(c.model) ? 'data-level="' + c.id + '.d"' : ''
      return `<g data-id="${c.id}" class="component ${selection.has(c.id) ? 'selected' : ''}" transform="translate(${c.x} ${c.y})">
 <g transform="rotate(${90 * c.turn})"><rect x="-40" y="-22" width="80" height="44" rx="5" fill="${selection.has(c.id) ? '#d3eeea' : 'transparent'}"/>
 <path d="${part.symbol}" stroke="currentColor" fill="none" stroke-width="2.6"/></g>
 ${gate ? `<text ${indicator} text-anchor="middle" y="5">${c.model === 'IN' ? c.params.level : c.model}</text><text text-anchor="middle" y="-35">${c.id}</text>` : c.model === 'G' ? '' : `<g text-anchor="${vertical ? 'start' : 'middle'}"><text class="name" x="${tx}" y="${vertical ? -5 : c.model === 'Q' ? -32 : -23}">${c.id}</text><text class="nominal" x="${tx}" y="${vertical ? 16 : 31}">${c.params.value != null ? display(c.params.value, part.unit) : c.model === 'S' ? (c.params.closed ? 'Вкл' : 'Выкл') : ''}</text></g>`}</g>`
    })
    .join('')
  sheet.innerHTML =
    `<defs><pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#c1d3df"/></pattern></defs><rect x="-20000" y="-20000" width="40000" height="40000" fill="url(#grid)"/>` +
    wires
      .map((w) => {
        const points = [at(w.a), ...w.bends, at(w.b)].map((p) => p.x + ',' + p.y).join(' ')
        return `<g data-id="${w.id}"><polyline class="wire ${selection.has(w.id) || active(w.a) ? 'selected' : ''}" points="${points}"/><polyline class="hit" points="${points}" fill="none" stroke="transparent" stroke-width="14"/></g>`
      })
      .join('') +
    parts +
    pins
      .map(
        (p) =>
          `<circle class="pin" ${p.key.includes('.') ? '' : 'data-joint'} data-pin="${p.key}" cx="${p.x}" cy="${p.y}" r="${p.key === start || active(p.key) ? 8 : 4}"><title>${p.key}</title></circle>`,
      )
      .join('') +
    probes
      .map(
        (q) =>
          `<g pointer-events="none" transform="translate(${at(q.at).x} ${at(q.at).y})"><path d="M0 0l16 -20" stroke="${colors.get(q.id) ?? '#268'}" stroke-width="2"/><circle cx="18" cy="-22" r="11" fill="${colors.get(q.id) ?? '#268'}"/><text x="18" y="-17" text-anchor="middle" style="fill:white">${q.id}</text></g>`,
      )
      .join('')
  for (const c of components) {
    if (!c.modelResource) continue
    const name = source.resources.find((r) => r.id === c.modelResource)!.name.slice(0, -5)
    const label = sheet.querySelector('[data-id="' + c.id + '"] .name')!
    label.textContent = c.id + ' · ' + (name.length > 14 ? name.slice(0, 13) + '…' : name)
  }
  indicators()
  el('fit').textContent = Math.round(100 * view.zoom) + '%'
}
function prop(
  title: string,
  value: number,
  unit: string,
  set: (p: Project, n: number) => void,
  parent = 'properties',
) {
  const label = document.createElement('label'),
    input = document.createElement('input')
  label.textContent = title
  input.value = display(value, unit)
  input.onchange = () => {
    const v = number(input.value, unit)
    input.value = display(value, unit)
    if (!Number.isFinite(v)) {
      status('Проверьте число и единицу измерения', true)
      return
    }
    edit((p) => set(p, v))
  }
  input.onkeydown = (e) => {
    if (e.key === 'Enter') input.blur()
  }
  label.append(input)
  el(parent).append(label)
}
function render() {
  field('title').value = project.title
  field('mode').value = project.experiments[0].mode
  const version = fileVersion(project)
  el('rev').textContent = (version > 1 ? '.psim v' + version + ' · ' : '') + 'Ред. ' + revision
  el('variants').textContent =
    'Варианты…' + (project.variants?.length ? ' (' + project.variants.length + ')' : '')
  el('files').textContent =
    'Файлы проекта…' + (project.resources.length ? ' (' + project.resources.length + ')' : '')
  for (const key of ['select', 'wire', 'A', 'B']) el(key).classList.toggle('active', tool === key)
  el('parts')
    .querySelectorAll('button')
    .forEach((button) => button.classList.toggle('active', tool === 'add:' + button.dataset.model))
  field('undo').disabled = !past.length
  field('redo').disabled = !future.length
  const c = project.components.find((x) => x.id === selected)
  field('rotate').disabled = !c
  field('delete').disabled = !selected
  field('copy').disabled = !c
  el('properties').textContent = c
    ? c.id + ' · ' + (c.model === 'X' ? 'Подсхема' : catalog[c.model].name)
    : 'Выберите элемент на схеме, чтобы изменить его параметры.'
  if (c && ['M', 'V', 'Vsin', 'Vpulse'].includes(c.model)) {
    const b = document.createElement('button')
    b.textContent = 'Измерить ток · B'
    b.onclick = () =>
      edit((p) => {
        p.probes = p.probes.filter((q) => q.id !== 'B')
        p.probes.push({ id: 'B', quantity: 'A', at: c.id + '.p', reference: null })
      })
    el('properties').append(b)
  }
  if (c && ['Q', 'D', 'LED', 'X'].includes(c.model)) {
    el('properties').append(modelPicker(project, c, edit))
    const r = project.resources.find((r) => r.id === c.modelResource)
    if (r) {
      const note = document.createElement('small')
      note.textContent = r.source
      el('properties').append(note)
    }
  }
  if (c?.model === 'FF') el('properties').append(' · начальный выход Q = 0')
  if (c)
    for (const key of Object.keys(c.params)) {
      const [name, unit] =
        c.model === 'X' ? [key, catalog[key[0]].unit] : (params[key] ?? ['Номинал', catalog[c.model].unit])
      prop(
        name,
        c.params[key],
        key === 'offset' ? catalog[c.model].unit : unit,
        (p, n) => (p.components.find((x) => x.id === c.id)!.params[key] = n),
      )
    }
  el('settings').replaceChildren()
  const exp = project.experiments[0]
  el('operate').hidden = exp.mode !== 'tran'
  const hasLogic = project.components.some((c) => logic.includes(c.model))
  for (const option of el('mode').querySelectorAll('option'))
    option.disabled = hasLogic && option.value !== 'tran'
  if (hasLogic && exp.mode !== 'tran') el('settings').textContent = 'Для логики выберите переходный процесс.'
  if (exp.mode !== 'op') {
    const ac = exp.mode === 'ac',
      tran = exp.mode === 'tran'
    const sources = project.components.filter((c) => independent(c.model))
    const unit = tran
      ? 'с'
      : ac
        ? 'Гц'
        : (catalog[sources.find((c) => c.id === exp.source)?.model ?? sources[0]?.model]?.unit ?? 'В')
    if (!tran) {
      const label = document.createElement('label'),
        list = document.createElement('select')
      label.textContent = 'Источник'
      for (const src of sources) list.add(new Option(src.id, src.id, false, exp.source === src.id))
      list.onchange = () => edit((p) => (p.experiments[0].source = list.value))
      label.append(list)
      el('settings').append(label)
      prop('Начало', exp.start, unit, (p, n) => (p.experiments[0].start = n), 'settings')
    }
    prop(tran ? 'Длительность' : 'Конец', exp.stop, unit, (p, n) => (p.experiments[0].stop = n), 'settings')
    prop(
      ac ? 'Точек на декаду' : 'Шаг',
      exp.step,
      ac ? '' : unit,
      (p, n) => (p.experiments[0].step = n),
      'settings',
    )
  }
  el('hint').textContent = start
    ? 'Выберите второй вывод · Esc — отмена'
    : tool.startsWith('add:')
      ? 'Щёлкните на листе для установки'
      : tool === 'select'
        ? 'Нажмите на вывод, чтобы начать провод'
        : 'Выберите вывод на схеме'
  paint()
  draw()
}
function choose(nextTool: string) {
  bends = []
  start = ''
  tool = nextTool
  render()
}
function terminal(pin: string, negative = false) {
  if (tool === 'A' || tool === 'B') {
    edit((p) => {
      const q = p.probes.find((probe) => probe.id === tool)
      if (negative && q) {
        if (q.quantity !== 'V') throw new Problem('probe', 'Выберите щуп напряжения')
        q.reference = pin
        return
      }
      const part = p.components.find((c) => c.id === pin.split('.')[0])
      p.probes = p.probes.filter((q) => q.id !== tool)
      p.probes.push({ id: tool, at: pin, reference: null, quantity: part?.model === 'M' ? 'A' : 'V' })
    })
    choose('select')
  } else if (!start) {
    start = pin
    render()
  } else {
    const a = start
    if (a !== pin) edit((p) => connect(p, a, pin, bends))
    bends = []
    start = ''
    render()
  }
}
let bends: Point[] = []
function place(at: Point) {
  const model = tool.slice(4)
  group.clear()
  edit((p) => {
    if (model === 'library' && pendingModel) {
      const file = p.resources.find((r) => r.sha256 === pendingModel!.sha256) ?? pendingModel
      if (!p.resources.includes(file)) p.resources.push(file)
      const m = readModel(file)
      const kind = m.type === 'D' ? 'D' : m.type === 'NPN' ? 'Q' : 'X'
      selected = next(p, kind)
      const params =
        m.type === 'SUBCKT' ? Object.fromEntries(m.parts.map((part) => [part.id, part.value])) : {}
      p.components.push({ id: selected, model: kind, modelResource: file.id, turn: 0, ...at, params })
      return
    }
    selected = next(p, model)
    p.components.push({ id: selected, model, turn: 0, ...at, params: { ...catalog[model].defaults } })
  })
  choose('select')
}
function ids() {
  return group.size ? group : new Set([selected])
}
let gesture:
  { kind: 'move' | 'pan' | 'frame'; at: Point; x: number; y: number; view: Project['view'] } | undefined
let space = false
// SVG nodes are replaced after selection, so native dblclick may lose its target.
let lastPress = { id: '', time: -Infinity, x: 0, y: 0 }
sheet.onpointerdown = (e) => {
  if (e.button === 2) return
  const hit = (e.target as Element).closest<SVGElement>('[data-id],[data-pin]')?.dataset
  const pan = e.button === 1 || space
  const at = point(e)
  if (!pan) {
    highlighted = ''
    if (hit?.pin && !(e.altKey && !hit.pin.includes('.'))) return terminal(hit.pin, e.shiftKey)
    if (tool.startsWith('add:')) return place(at)
    if (start || tool === 'wire') {
      if (hit?.id && project.wires.some((w) => w.id === hit.id)) {
        const from = start
        let key = ''
        edit((p) => {
          key = split(p, hit.id!, at)
          if (from) connect(p, from, key, bends)
        })
        if (!from && project.junctions.some((j) => j.id === key)) start = key
        bends = []
        render()
        return
      }
      if (start) bends.push(at)
      return
    }
    const id = hit?.id ?? hit?.pin ?? ''
    if (e.shiftKey && id) {
      if (selected) group.add(selected)
      if (group.has(id)) group.delete(id)
      else group.add(id)
      selected = [...group][0] ?? ''
      render()
      return
    }
    const previous = lastPress
    lastPress = { id, time: e.timeStamp, x: e.clientX, y: e.clientY }
    if (
      id &&
      selected === id &&
      id === previous.id &&
      e.timeStamp - previous.time < 400 &&
      Math.hypot(previous.x - e.clientX, previous.y - e.clientY) < 5
    ) {
      lastPress.id = ''
      e.preventDefault()
      editNominal(e)
      return
    }
    if (!group.has(id)) group.clear()
    selected = id
  }
  gesture = {
    kind: pan ? 'pan' : selected ? 'move' : 'frame',
    at,
    x: e.clientX,
    y: e.clientY,
    view: { ...project.view },
  }
  sheet.setPointerCapture(e.pointerId)
  render()
}
sheet.onpointermove = (e) => {
  const at = point(e)
  if (!gesture) {
    if (start) {
      const a = terminals(project).find((q) => q.key === start)!
      sheet.querySelector('.preview')?.remove()
      sheet.insertAdjacentHTML(
        'beforeend',
        `<polyline class="wire preview" points="${[a, ...bends, at].map((q) => q.x + ',' + q.y).join(' ')}"/>`,
      )
      el('hint').textContent = (e.target as Element).closest('.hit,.wire')
        ? 'Соединить с проводом через узел'
        : 'Щелчок — изгиб без соединения · Esc — отмена'
    }
    return
  }
  const g = gesture
  if (g.kind === 'pan') {
    const { x, y, zoom } = g.view
    project.view = {
      x: bounded(x + (g.x - e.clientX) / zoom),
      y: bounded(y + (g.y - e.clientY) / zoom),
      zoom,
    }
    paint()
  } else if (g.kind === 'move') {
    const copy = cloneProject()
    translate(copy, ids(), at.x - g.at.x, at.y - g.at.y)
    paint(copy)
  } else {
    sheet.querySelector('.frame')?.remove()
    sheet.insertAdjacentHTML(
      'beforeend',
      `<rect class="frame" x="${Math.min(g.at.x, at.x)}" y="${Math.min(g.at.y, at.y)}" width="${Math.abs(at.x - g.at.x)}" height="${Math.abs(at.y - g.at.y)}" fill="#22aacc22" stroke="#1488aa"/>`,
    )
  }
}
sheet.onpointerup = (e) => {
  const g = gesture
  if (!g) return
  gesture = undefined
  const at = point(e)
  if (g.kind === 'move') edit((p) => translate(p, ids(), at.x - g.at.x, at.y - g.at.y))
  if (g.kind === 'frame' && (at.x !== g.at.x || at.y !== g.at.y)) {
    group = new Set(
      [...project.components, ...project.junctions]
        .filter((o) => (o.x - at.x) * (o.x - g.at.x) <= 0 && (o.y - at.y) * (o.y - g.at.y) <= 0)
        .map((o) => o.id),
    )
    selected = [...group][0] ?? ''
  }
  render()
}
sheet.onpointercancel = () => {
  gesture = undefined
  paint()
}
function editNominal(e: PointerEvent) {
  const input = el('properties').querySelector('input')
  if (!input || !selected || project.components.some((c) => c.id === selected && c.model === 'X')) return
  const inline = input.cloneNode() as HTMLInputElement
  const box = el('board').getBoundingClientRect()
  inline.id = 'inline'
  inline.setAttribute('aria-label', 'Изменить параметр')
  inline.style.left = Math.max(0, Math.min(box.width - 150, e.clientX - box.left - 70)) + 'px'
  inline.style.top = Math.max(0, Math.min(box.height - 36, e.clientY - box.top - 16)) + 'px'
  inline.onblur = () => {
    inline.remove()
    if (input.isConnected) {
      input.value = inline.value
      input.dispatchEvent(new Event('change'))
    }
  }
  inline.onkeydown = (key) => {
    if (key.key === 'Escape') {
      inline.onblur = null
      inline.remove()
      sheet.focus()
    } else if (key.key === 'Enter') inline.blur()
  }
  el('board').append(inline)
  inline.select()
}
sheet.onwheel = (e) => {
  e.preventDefault()
  const rect = sheet.getBoundingClientRect(),
    v = project.view
  const z = Math.min(4, Math.max(0.25, v.zoom * (e.deltaY > 0 ? 0.8 : 1.25)))
  v.x = bounded(v.x + (e.clientX - rect.left - rect.width / 2) * (1 / v.zoom - 1 / z))
  v.y = bounded(v.y + (e.clientY - rect.top - rect.height / 2) * (1 / v.zoom - 1 / z))
  v.zoom = z
  paint()
}
sheet.ondragover = (e) => e.preventDefault()
sheet.ondrop = (e) => {
  e.preventDefault()
  const model = e.dataTransfer?.getData('application/x-polden')
  if (model && Object.hasOwn(catalog, model)) {
    tool = 'add:' + model
    place(point(e))
  }
}
document.addEventListener('keydown', (e) => {
  if (
    e.defaultPrevented ||
    document.body.classList.contains('operating') ||
    document.querySelector('dialog[open]')
  )
    return
  const command = e.ctrlKey || e.metaKey
  if (e.code === 'F5') {
    e.preventDefault()
    ;(e.target as HTMLElement).blur()
    run()
    return
  }
  if (command && e.code === 'KeyS') {
    e.preventDefault()
    ;(e.target as HTMLElement).blur()
    save()
    return
  }
  if ((e.target as HTMLElement).matches('input,select,textarea')) return
  if (e.code === 'Escape') {
    highlighted = ''
    gesture = undefined
    selected = ''
    group.clear()
    choose('select')
    return
  }
  if (command) {
    const id = ({ KeyZ: e.shiftKey ? 'redo' : 'undo', KeyY: 'redo', KeyD: 'copy' } as Record<string, string>)[
      e.code
    ]
    if (id) {
      e.preventDefault()
      el(id).click()
    }
    return
  }
  if (e.code === 'Space') {
    space = true
    return
  }
  if (e.code === 'Delete') el('delete').click()
  if (e.code === 'KeyR') el('rotate').click()
  if (e.code.startsWith('Arrow') && selected) {
    e.preventDefault()
    edit((p) =>
      translate(
        p,
        ids(),
        e.code === 'ArrowRight' ? 20 : e.code === 'ArrowLeft' ? -20 : 0,
        e.code === 'ArrowUp' ? -20 : e.code === 'ArrowDown' ? 20 : 0,
      ),
    )
  }
})
window.onkeyup = (e) => {
  if (e.code === 'Space') space = false
}
window.onblur = () => (space = false)
el('toggle').onclick = () => {
  const hidden = (el('instruments').hidden = !el('instruments').hidden)
  el('toggle').setAttribute('aria-expanded', String(!hidden))
}
el('terminals').onclick = () => {
  const dialog = el('connections') as HTMLDialogElement
  const list = el('terminal') as HTMLSelectElement
  list.replaceChildren()
  for (const { key } of terminals(project)) list.add(new Option(key, key))
  if (!list.length) {
    status('Сначала поставьте компонент')
    return
  }
  el('apply').textContent =
    tool === 'A' || tool === 'B' ? 'Поставить щуп ' + tool : start ? 'Соединить с ' + start : 'Начать провод'
  el('apply').onclick = () => {
    dialog.close()
    terminal(list.value)
    if (start) el('terminals').click()
    else sheet.focus()
  }
  el('pick').onclick = () => {
    dialog.close()
    selected = list.value.split('.')[0]
    group.clear()
    choose('select')
    sheet.focus()
  }
  dialog.showModal()
  list.focus()
}
el('copy').onclick = () =>
  edit((p) => {
    group = duplicate(p, ids())
    selected = [...group][0] ?? ''
  })
el('drafts').onclick = () => {
  const dialog = el('recovery') as HTMLDialogElement
  const list = dialog.querySelector('section')!
  list.replaceChildren()
  try {
    for (const d of drafts()) {
      const row = document.createElement('div'),
        label = document.createElement('span')
      label.textContent = d.project
        ? d.project.title + ' · ' + new Date(d.time).toLocaleString()
        : 'Неизвестный формат'
      row.append(label)
      for (const name of ['Открыть', 'Скачать', 'Удалить']) {
        const b = document.createElement('button')
        b.textContent = name
        b.disabled = name === 'Открыть' && !d.project
        b.onclick = async () => {
          if (name === 'Открыть') {
            try {
              const restored = await open(new TextEncoder().encode(d.text).buffer)
              if (!dialog.open || !row.isConnected) return
              dialog.close()
              replace(restored)
            } catch (err) {
              label.textContent = (err as Error).message
            }
          }
          if (name === 'Скачать') download(d.text, 'draft.psim')
          if (name === 'Удалить' && confirm('Удалить этот черновик?')) {
            localStorage.removeItem(d.key)
            row.remove()
          }
        }
        row.append(b)
      }
      list.append(row)
    }
    if (!list.children.length) list.textContent = 'Нет локальных черновиков'
    dialog.showModal()
  } catch (err) {
    fail(err)
  }
}
try {
  const count = drafts().length
  if (count) el('drafts').textContent += ' (' + count + ')'
} catch {}
for (const [model, part] of Object.entries(catalog)) {
  const b = document.createElement('button')
  b.dataset.model = model
  b.innerHTML = `<svg viewBox="-45 -25 90 55"><path stroke="currentColor" stroke-width="4" fill="none" d="${part.symbol}"/></svg>${part.name}`
  b.draggable = true
  b.ondragstart = (e) => e.dataTransfer?.setData('application/x-polden', model)
  b.onclick = (e) => {
    choose('add:' + model)
    if (!e.detail) {
      place({ x: snap(project.view.x), y: snap(project.view.y) })
      sheet.focus()
    }
  }
  el('parts').append(b)
}
field('search').oninput = () => {
  for (const b of el('parts').querySelectorAll('button'))
    b.style.display = (b.textContent + ' ' + b.dataset.model)
      .toLowerCase()
      .includes(field('search').value.toLowerCase())
      ? ''
      : 'none'
}
for (const id of ['select', 'wire', 'A', 'B']) el(id).onclick = () => choose(id)
el('rotate').onclick = () =>
  edit((p) => {
    const c = p.components.find((c) => c.id === selected)!
    c.turn = (c.turn + 1) % 4
  })
el('delete').onclick = () =>
  edit((p) => {
    remove(p, ids())
    group.clear()
    selected = ''
  })
el('undo').onclick = () => {
  if (past.length) {
    future.push(project)
    change(past.pop()!)
  }
}
el('redo').onclick = () => {
  if (future.length) {
    past.push(project)
    change(future.pop()!)
  }
}
function fittedView() {
  const pts = [...project.components, ...project.junctions, ...project.wires.flatMap((w) => w.bends)]
  const xs = pts.map((q) => q.x),
    ys = pts.map((q) => q.y)
  const l = Math.min(...xs),
    r = Math.max(...xs),
    t = Math.min(...ys),
    b = Math.max(...ys)
  return pts.length
    ? {
        x: (l + r) / 2,
        y: (t + b) / 2,
        zoom: Math.max(
          0.25,
          Math.min(1, sheet.clientWidth / (r - l + 180), sheet.clientHeight / (b - t + 140)),
        ),
      }
    : { x: 0, y: 0, zoom: 1 }
}
for (const [key, factor] of [
  ['plus', 1.25],
  ['minus', 0.8],
  ['fit', 0],
] as const)
  el(key).onclick = () => {
    if (factor) project.view.zoom = Math.min(4, Math.max(0.25, project.view.zoom * factor))
    else project.view = fittedView()
    paint()
  }
el('mode').onchange = () => {
  edit((p) => selectMode(p, field('mode').value as Project['experiments'][0]['mode']))
  field('mode').value = project.experiments[0].mode
}
el('netlist').onclick = () => {
  try {
    download(compile(project).deck, project.title + '.cir')
  } catch (err) {
    fail(err)
  }
}
el('title').onchange = () => {
  edit((p) => (p.title = field('title').value))
  field('title').value = project.title
}
el('operate').onclick = () => {
  const issues = wiringProblems(project)
  showProblems(issues)
  if (issues.length) return
  const update = JSON.stringify(project.models) !== JSON.stringify(build)
  if (update && !confirm('Версии движка или моделей отличаются. Начать управление с текущей сборкой?')) return
  stop()
  choose('select')
  if (el('instruments').hidden) el('toggle').click()
  document.body.classList.add('operating')
  document.querySelector('header')!.inert = true
  el('board').inert = true
  el('hint').hidden = true
  el('variant-result').hidden = true
  operate(
    project,
    revision,
    (data, action) => {
      result = data
      if (!data) applied.clear()
      if (action) {
        const c = project.components.find((c) => c.id === action.id)!
        if (c.model === 'S') applied.set(c.id, action.value ? 'Вкл' : 'Выкл')
        if (c.model === 'SENSOR') applied.set(c.id, display(action.value, 'В'))
        if (c.model === 'POT') applied.set(c.id, display(action.value, '%'))
      }
      if (data) indicators()
      else paint()
      scope(data, project, highlight)
    },
    status,
    (recording) => {
      applied.clear()
      document.body.classList.remove('operating')
      document.querySelector('header')!.inert = false
      el('board').inert = false
      result = undefined
      if (recording)
        edit((copy) => {
          copy.recording = recording
          copy.models = { ...build }
        })
      else status('Редактирование схемы')
      render()
      el('operate').focus()
    },
  )
}
el('run').onclick = () => run()
el('download').onclick = el('save').onclick = save
el('new').onclick = () => replace(blank())
el('rc').onclick = () => replace(example())
el('divider').onclick = () => replace(example(false))
el('logic').onclick = () => replace(mixedExample(false))
el('mixed').onclick = () => replace(mixedExample(true))
el('open').onclick = () => field('file').click()
let fileRequest = 0
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-example]'))
  button.onclick = () =>
    loadProject(async () => {
      const response = await fetch(button.dataset.example!)
      if (!response.ok) throw Error('Не удалось открыть пример.')
      return response.blob()
    })
field('file').onchange = () => {
  const file = field('file').files?.[0]
  field('file').value = ''
  if (file) loadProject(async () => file)
}
async function loadProject(read: () => Promise<Blob>) {
  const request = ++fileRequest,
    initial = revision
  try {
    const file = await read()
    if (file.size > maxBytes) throw new Error('Файл больше 2 МиБ')
    const loaded = await open(await file.arrayBuffer())
    if (request !== fileRequest || revision !== initial) return
    replace(loaded)
  } catch (err) {
    if (request === fileRequest && revision === initial) status((err as Error).message, true)
  }
}
document.addEventListener('click', (e) =>
  document.querySelectorAll('details').forEach((d) => {
    if (!d.querySelector('summary')!.contains(e.target as Node)) d.open = false
  }),
)
new ResizeObserver(() => {
  paint()
  draw()
}).observe(el('board'))
render()
run()
el('offline').onclick = async () => {
  try {
    if (!navigator.serviceWorker) throw Error('Для офлайн-работы откройте СИМ на localhost или по HTTPS')
    status('Сохраняем приложение на устройстве…')
    const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    const pending = registration.installing
    if (pending)
      await new Promise<void>((resolve, reject) => {
        pending.onstatechange = () => {
          if (['installed', 'activated'].includes(pending.state)) resolve()
          if (pending.state === 'redundant') reject(Error('Не удалось сохранить приложение'))
        }
      })
    await navigator.serviceWorker.ready
    status(
      registration.waiting ? 'Обновление готово. Закройте вкладки СИМ для установки.' : 'Офлайн-копия готова',
    )
  } catch (err) {
    fail(err)
  }
}
