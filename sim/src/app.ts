import { deviceEditor, embedded } from '../../shared/device-editor'
import { transfer } from './pcb-transfer'
import { namedTraces, netLayer } from './net-view'
import { counterSource, synthesize } from './hdl'
import { busGates } from './bus-logic'
import { editPinLabels } from './pin-labels'
import { initParts } from './part-library'
import { partSvg, sectionBoxes } from './symbols'
import { binding, imageProfile, roleOf, offsets, rotate as turnPoint, passportRows } from './parts'
import type { Part as Definition } from '../../components/part'
import { showPassport, instructions } from './passport'
import {
  grid,
  pathOf,
  endpoints,
  nearestSegment,
  moveSegment,
  moveCorner,
  deleteCorner,
  orthogonal,
  route,
} from './routes'
import { retroPart } from './retro-ui'
import { binaryROM, firmware } from './firmware'
import { diskSession } from './disk-ui'
import { power, paintDevice } from './device'
import type { DeviceFrame } from './device'
import { operate, wireButton } from './live'
import { initVariants } from './variants'
import { initLibrary } from './library'
import { readModel, type Resource } from './resources'
import { initFiles, modelPicker } from './files'
import { simulate } from './run'
import { initScope, scope } from './scope'
import type { Data } from './measure'
import {
  wireNamedNet,
  labelBuses,
  reroute,
  terminals,
  split,
  connect,
  remove,
  duplicate,
  translate,
} from './editor'
import { checkpoint, detach, drafts } from './drafts'
import {
  independent,
  catalog,
  display,
  number,
  params,
  logic,
  retro,
  retroSize,
  poweredModel,
  standaloneGate,
} from './catalog'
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
  minZoom,
  type Variant,
  Problem,
  maxBytes,
  type Project,
  type Point,
} from './project'
import { compile, networks, wiringProblems, erc } from './circuit'
const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
const sheet = document.querySelector<SVGSVGElement>('#sheet')!
let project = blank(),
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
let frame: DeviceFrame | undefined
let powered: Project | undefined
const colors = new Map([
  ['A', '#008981'],
  ['B', '#c4670b'],
])
const bounded = (value: number) => Math.max(-10000, Math.min(10000, value))
const snap = grid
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
    button.dataset.level = issue.code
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
  const errors = issues.filter((i) => !['limit', 'warning'].includes(i.code)).length
  status('Проверка схемы · ошибок ' + errors + ' · всего замечаний ' + issues.length, errors > 0)
  panel.querySelector('button')?.focus()
}
function stop() {
  worker?.abort()
  worker = undefined
  field('variants').disabled = false
  el('run').textContent = '▶ Расчёт'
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
  if (record && embedded) status('Изменения в редакторе · сохраните в устройство')
  if (record && !embedded)
    try {
      checkpoint(project)
      status('Черновик сохранён · «Расчёт» для пересчёта')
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
const disks = diskSession(download)
function replace(p: Project, discardChanges = false) {
  if (!discardChanges && dirty && !confirm('Заменить текущий проект и потерять несохранённые изменения?'))
    return
  if (!disks.discard()) return
  projects.close()
  handle = undefined
  detach()
  group.clear()
  past = []
  future = []
  selected = ''
  tool = 'select'
  change(p, false)
  dirty = false
  status('Проект открыт')
  return true
}
function download(text: BlobPart, name: string) {
  const url = URL.createObjectURL(new Blob([text]))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const projects = el('projects') as HTMLDialogElement
let handle: FileSystemFileHandle | undefined
const recents = 'polden-sim:recent'
function recent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(recents) ?? '[]')
    if (Array.isArray(list)) return list.filter((x) => typeof x === 'string').slice(0, 5)
  } catch {}
  return []
}
function remember(p: Project) {
  try {
    const text = serialize(p)
    const list = [text, ...recent().filter((s) => s !== text)].slice(0, 5)
    while (list.length > 1 && JSON.stringify(list).length > 1000000) list.pop()
    localStorage.setItem(recents, JSON.stringify(list))
  } catch {
    status('Не удалось обновить недавние проекты. Проверьте место в браузере.', true)
  }
}
function chooser() {
  const list = el('recent')
  list.replaceChildren()
  el('project-error').textContent = ''
  if (navigator.serviceWorker?.controller) el('offline-state').textContent = 'Офлайн-копия установлена'
  for (const text of recent()) {
    try {
      const b = document.createElement('button')
      b.textContent = check(JSON.parse(text)).title
      b.onclick = () => loadProject(async () => new Blob([text]))
      list.append(b)
    } catch {}
  }
  if (!list.children.length) list.textContent = 'Здесь появятся копии открытых и сохранённых проектов.'
  projects.showModal()
}
async function save(as = false, copy = false) {
  const current = project
  try {
    const text = serialize(current)
    let target = copy ? undefined : handle
    let name = current.title + '.psim'
    if (as) {
      const picker = (
        window as Window & {
          showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
        }
      ).showSaveFilePicker
      if (picker) {
        try {
          target = await picker.call(window, { suggestedName: name })
        } catch (e) {
          if ((e as Error).name === 'AbortError') return
          target = undefined
        }
      } else {
        const chosen = prompt('Имя копии проекта', name)?.trim()
        if (!chosen) return
        name = chosen.endsWith('.psim') ? chosen : chosen + '.psim'
      }
    }
    if (target) {
      try {
        const writer = await target.createWritable()
        await writer.write(text)
        await writer.close()
        if (current === project) handle = target
        status('Проект сохранён')
      } catch {
        target = undefined
        status('Нет доступа к файлу. Скачиваем копию.', true)
      }
    } else status('Запрошено скачивание проекта')
    if (!target) download(text, name)
    if (current === project) dirty = false
    if (!embedded) remember(current)
    return current === project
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
  scope(result, powered ?? project, highlight)
}
initScope(draw, download)
initVariants(() => project, edit, run)
initFiles(() => project, edit, download)
let pendingPart: Definition | undefined
const browsePart = initParts(
  () => project,
  (part, keyboard) => {
    pendingPart = part
    choose('add:part')
    if (keyboard) place({ x: snap(project.view.x), y: snap(project.view.y) })
    sheet.focus()
  },
  download,
  (id, part) => {
    edit((p) => {
      const c = p.components.find((c) => c.id === id)!
      const moved = JSON.stringify(c.part!.sections) !== JSON.stringify(part.sections)
      if (c.offsets!.length !== part.sections.length) c.offsets = offsets(part)
      c.part = part
      if (moved) reroute(p, new Set([id]))
    })
    showProblems(erc(project))
  },
)
el('erc').onclick = () => {
  const results = erc(project)
  showProblems(results)
  if (!results.length) status('ERC · нарушений по доступным правилам не найдено')
}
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
function indicators(data = result) {
  if (!document.body.classList.contains('operating') || !data) return
  for (const [id, value] of applied) {
    const label = sheet.querySelector('[data-id="' + id + '"] .nominal')
    if (label) label.textContent = value
  }
  for (const light of data.lines.filter((l) => l.id.startsWith('@LED:'))) {
    sheet
      .querySelector('[data-id="' + light.id.slice(5) + '"]')
      ?.classList.toggle('high', light.values.at(-1)! > 1.5)
  }
  if (!data.events.length) return
  const nets = networks(project)
  const levels = new Map(data.events.map((e) => [nets.get(e.name), e.points.at(-1)?.value[0]]))
  for (const label of sheet.querySelectorAll<SVGTextElement>('[data-level]')) {
    const value = levels.get(nets.get(label.dataset.level!))
    if (value) {
      label.textContent = value
      label.closest('.component')?.classList.toggle('high', value === '1')
    }
  }
}
// Keep the sheet DOM stable while navigating. Large sheets also skip paint and layout
// of distant packages, their pin targets and labels. Wires remain visible across the viewport.
let packages: { x: number; y: number; dx: number; dy: number; nodes: SVGElement[]; hidden: boolean }[] = []
function indexPackages(source: Project) {
  packages = []
  if (source.labels.length < 400) return
  const byId = new Map<string, (typeof packages)[number]>()
  for (const c of source.components) {
    if (!c.part) continue
    const boxes = sectionBoxes(c)
    const margin = Math.max(280, (c.id.length + c.part.marking.length + 4) * 6)
    const dx = Math.max(...boxes.flatMap((b) => [c.x - b.left, b.right - c.x]))
    const dy = Math.max(...boxes.flatMap((b) => [c.y - b.top, b.bottom - c.y]))
    const box = {
      x: c.x,
      y: c.y,
      dx: dx + margin,
      dy: dy + (c.turn % 2 ? margin : 80),
      nodes: [],
      hidden: false,
    }
    packages.push(box)
    byId.set(c.id, box)
  }
  const labels = new Map(source.labels.map((l) => [l.id, l.at]))
  for (const node of sheet.querySelectorAll<SVGElement>('.component,.net-label,.pin')) {
    const { id, pin } = node.dataset
    const key = pin ?? labels.get(id!) ?? id
    if (key) byId.get(key.split('.')[0])?.nodes.push(node)
  }
}
let deviceView: Project['view'] | undefined
function currentView() {
  return document.body.classList.contains('operating') ? (deviceView ?? fittedView()) : project.view
}
el('device-fit').onclick = () => {
  deviceView = undefined
  viewport(fittedView())
}
function viewport(view = project.view) {
  const width = sheet.clientWidth / view.zoom,
    height = sheet.clientHeight / view.zoom
  for (const box of packages) {
    const hidden =
      Math.abs(view.x - box.x) > width / 2 + box.dx || Math.abs(view.y - box.y) > height / 2 + box.dy
    if (hidden === box.hidden) continue
    box.hidden = hidden
    for (const node of box.nodes) node.style.display = hidden ? 'none' : ''
  }
  sheet.setAttribute('viewBox', [view.x - width / 2, view.y - height / 2, width, height].join(' '))
  el('fit').textContent = Math.round(100 * view.zoom) + '%'
}
// A worker may finish after a move, a project switch or a change of selection.
let layoutKey = '',
  routed: ReturnType<typeof namedTraces> = []
let router: Worker | undefined
let showRoutes = () => {}
function drawNamed(
  source: Project,
  pins: Parameters<typeof namedTraces>[1],
  active: (key: string) => boolean | null,
) {
  const key = source.labels.length
    ? JSON.stringify([
        source.labels.map((l) => [l.at, l.text]),
        [...pins.values()].map(({ x, y, key }) => [key, x, y]),
        source.components.map((c) => [c.model, c.turn, c.x, c.y]),
      ])
    : ''
  showRoutes = () => {
    const layer = sheet.querySelector('#named-connections')
    if (layer) layer.innerHTML = netLayer(routed, active)
  }
  if (layoutKey !== key) {
    router?.terminate()
    router = undefined
    layoutKey = key
    routed = []
    if (key) {
      const worker = new Worker('net-worker.js', { type: 'module' })
      router = worker
      worker.onmessage = ({ data }) => {
        if (router !== worker) return
        routed = data
        showRoutes()
        worker.terminate()
        router = undefined
      }
      worker.postMessage({ project: { ...source, resources: [] }, pins })
    }
  }
  return '<g id="named-connections">' + netLayer(routed, active) + '</g>'
}
function paint(source = project) {
  const { components, wires, probes } = source
  const owners = new Map(components.map((c) => [c.id, c]))
  const pins = terminals(source)
  const lookup = new Map(pins.map((pin) => [pin.key, pin]))
  const at = (key: string) => lookup.get(key)!
  const focus = highlighted || source.labels.find((l) => l.id === selected)?.at
  const nets = focus ? networks(source) : null
  const active = (key: string) => nets && nets.get(key) === nets.get(focus!)
  const selection = ids()
  const degree = new Map<string, number>()
  for (const w of wires) for (const key of [w.a, w.b]) degree.set(key, (degree.get(key) ?? 0) + 1)
  const editing = !document.body.classList.contains('operating') && tool === 'select' && !start
  const wire = editing ? wires.find((w) => w.id === selected) : undefined
  const parts = components
    .map((c) => {
      if (c.part) return partSvg(c, selection.has(c.id))
      if (retro.includes(c.model)) return retroPart(c, source, selection.has(c.id))
      if (['AVR', 'PICO', 'PICO2', 'LCD', 'HEAT'].includes(c.model)) {
        const heat = c.model === 'HEAT'
        const lcd = c.model === 'LCD'
        const w = lcd ? 146 : heat ? 106 : 86,
          h = lcd ? 98 : heat ? 55 : ['PICO', 'PICO2'].includes(c.model) ? 160 : 140
        const legs = pinPositions({ ...c, turn: 0, x: 0, y: 0 }, source)
          .map(({ x, y }, i) => {
            const label = catalog[c.model].pins[i].toUpperCase()
            return `<path d="M${x} ${y}h${x < 0 ? 14 : -14}" stroke="currentColor"/><text class="chip-pin" x="${x < 0 ? 6 - w : w - 6}" y="${y + 4}" text-anchor="${x < 0 ? 'start' : 'end'}">${label}</text>`
          })
          .join('')
        const face = heat
          ? `<path class="coil" fill="none" stroke="#7993a1" stroke-width="4" d="${catalog.HEAT.symbol}" transform="translate(0 -20)"/>
          <text text-anchor="middle" class="temperature" y="12">${c.params.ambient} °C</text>
          <text text-anchor="middle" class="name" y="39">${c.id}</text>`
          : lcd
            ? `<rect x="-94" y="-62" width="226" height="96" rx="6" fill="#205d48"/>
        <rect x="-84" y="-52" width="206" height="76" rx="3" fill="#a9cf88" stroke="#1c3528" stroke-width="5"/>
        <text class="lcd-line" x="-70" y="-21"></text><text class="lcd-line" x="-70" y="6"></text>`
            : ''
        return `<g data-id="${c.id}" class="component ${selection.has(c.id) ? 'selected' : ''}" transform="translate(${c.x} ${c.y}) rotate(${90 * c.turn})">
        <rect class="chip" x="${-w}" y="${-h}" width="${w * 2}" height="${h * 2}" rx="5"/>${legs}${face}
        ${
          heat
            ? ''
            : `<text text-anchor="middle" x="${lcd ? 19 : 0}" y="${lcd ? 61 : 0}">${lcd ? 'LCD 1602' : ['PICO', 'PICO2'].includes(c.model) ? (c.model === 'PICO2' ? 'Pico 2' : 'Pico') : 'ATmega328P'}</text>
        <text class="name" text-anchor="middle" x="${lcd ? 19 : 0}" y="${lcd ? 80 : 22}">${c.id}</text>`
        }</g>`
      }
      if (c.model === 'X' || c.model === 'HDL') {
        const block = c.model === 'HDL' ? catalog.HDL : blockOf(source, c)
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
 ${c.model === 'LED' ? '<circle class="lamp" r="20"/>' : ''}
 <path d="${part.symbol}" stroke="currentColor" fill="none" stroke-width="2.6"/></g>
 ${gate ? `<text ${indicator} text-anchor="middle" y="5">${c.model === 'IN' ? c.params.level : c.model}</text><text text-anchor="middle" y="-35">${c.id}</text>` : c.model === 'G' ? '' : c.model === 'PWR' ? '<text y="-34" text-anchor="middle" class="name">VCC</text>' : `<g text-anchor="${vertical ? 'start' : 'middle'}"><text class="name" x="${tx}" y="${vertical ? -5 : c.model === 'Q' ? -32 : -23}">${c.id}</text><text class="nominal" x="${tx}" y="${vertical ? 16 : 31}">${c.params.value != null ? display(c.params.value, part.unit) : c.model === 'S' ? (c.params.closed ? 'Вкл' : 'Выкл') : ''}</text></g>`}</g>`
    })
    .join('')
  sheet.innerHTML =
    `<defs><pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#c1d3df"/></pattern></defs><rect x="-20000" y="-20000" width="40000" height="40000" fill="url(#grid)"/>` +
    drawNamed(source, lookup, active) +
    wires
      .map((w) => {
        const points = pathOf(w, lookup)
          .map((p) => p.x + ',' + p.y)
          .join(' ')
        return `<g data-id="${w.id}"><polyline class="clearance" points="${points}"/><polyline class="wire ${selection.has(w.id) || active(w.a) ? 'selected' : ''}" points="${points}"/><polyline class="hit" points="${points}" fill="none" stroke="transparent" stroke-width="14"/></g>`
      })
      .join('') +
    parts +
    source.labels
      .filter((l) => l.at)
      .map((l) => {
        const pt = at(l.at!)
        const owner = owners.get(l.at!.split('.')[0])
        if (owner && (owner.part?.sections.length === 1 || retro.includes(owner.model)) && pt.x !== owner.x) {
          const left = pt.x < owner.x
          return `<text class="net-label ${active(l.at!) ? 'focused' : ''}" text-anchor="${left ? 'end' : 'start'}" data-id="${l.id}" x="${pt.x + (left ? -10 : 10)}" y="${pt.y + 4}">${l.text}</text>`
        }
        return `<text class="net-label ${active(l.at!) ? 'focused' : ''}" data-id="${l.id}" x="${pt.x + 7}" y="${pt.y - 9}">${l.text}</text>`
      })
      .join('') +
    (wire
      ? pathOf(wire, lookup)
          .slice(1, -1)
          .map(
            (pt, i) =>
              `<rect class="bend" data-id="${wire.id}" data-bend="${i + 1}" x="${pt.x - 5}" y="${pt.y - 5}" width="10" height="10"><title>Перетащите угол · правая кнопка удаляет изгиб</title></rect>`,
          )
          .join('')
      : '') +
    pins
      .map(
        (p) =>
          `<circle class="pin ${(degree.get(p.key) ?? 0) > 1 ? 'branch' : ''}" ${p.key.includes('.') ? '' : 'data-joint'} data-pin="${p.key}" cx="${p.x}" cy="${p.y}" r="${p.key === start || active(p.key) ? 8 : 4}"><title>${p.key}</title></circle>`,
      )
      .join('') +
    probes
      .map(
        (q) =>
          `<g pointer-events="none" transform="translate(${at(q.at).x} ${at(q.at).y})"><path d="M0 0l16 -20" stroke="${colors.get(q.id) ?? '#268'}" stroke-width="2"/><circle cx="18" cy="-22" r="11" fill="${colors.get(q.id) ?? '#268'}"/><text x="18" y="-17" text-anchor="middle" style="fill:white">${q.id}</text></g>`,
      )
      .join('')
  indexPackages(source)
  viewport(document.body.classList.contains('operating') ? currentView() : source.view)
  for (const c of components) {
    if (!c.lab && !(c.modelResource && !c.part) && !['KEY', 'ZIO', 'BTN'].includes(c.model)) continue
    const node = sheet.querySelector<SVGGElement>('[data-id="' + c.id + '"]')!
    if (c.lab) {
      node.classList.add('lab')
      node.querySelector('.name')?.prepend('Стенд · ')
    }
    if (['KEY', 'ZIO'].includes(c.model) && document.body.classList.contains('operating')) {
      node.setAttribute('role', 'button')
      node.setAttribute('aria-label', 'Ввод ' + c.id)
      node.onclick = () => field('keys-' + c.id).focus()
    }
    if (c.model === 'BTN' && document.body.classList.contains('operating')) {
      wireButton(node, c.id)
    }
    if (!c.modelResource || c.part) continue
    const name = source.resources.find((r) => r.id === c.modelResource)!.name.slice(0, -5)
    const label = sheet.querySelector('[data-id="' + c.id + '"] .name')!
    label.textContent = c.id + ' · ' + (name.length > 14 ? name.slice(0, 13) + '…' : name)
  }
  indicators()
  if (frame) paintDevice(frame)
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
  const shown = unit ? display(value, unit) : String(value)
  input.value = shown
  input.onchange = () => {
    const v = number(input.value, unit)
    input.value = shown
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
function revisionLabel() {
  const version = fileVersion(project)
  el('rev').textContent = (version > 1 ? '.psim v' + version + ' · ' : '') + 'Ред. ' + revision
}
function render() {
  field('title').value = project.title
  field('mode').value = project.experiments[0].mode
  revisionLabel()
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
  const wire = project.wires.find((w) => w.id === selected)
  const label = project.labels.find((l) => l.id === selected && l.at)
  if (wire || label) {
    const panel = el('properties')
    panel.textContent = wire ? wire.a + ' ↔ ' + wire.b : 'Сеть ' + label!.text
    const name = document.createElement('button')
    name.textContent = 'Метка сети…'
    name.onclick = () => nameNet(wire?.a ?? label!.at!)
    panel.append(name)
    if (label) {
      const nets = networks(project)
      const pins = terminals(project).filter(
        (pin) => pin.key.includes('.') && nets.get(pin.key) === nets.get(label.at!),
      )
      const report = document.createElement('p')
      report.id = 'net-contacts'
      report.textContent = pins.length + ' контактов · ' + pins.map((p) => p.key).join(' · ')
      panel.append(report)
      const ends = [...new Set(project.labels.filter((l) => l.at && l.text === label.text).map((l) => l.at!))]
      if (ends.length > 1) {
        const convert = document.createElement('button')
        convert.id = 'net-to-wires'
        convert.textContent = 'Развести проводами'
        convert.title = 'Оставить одну метку и соединить выводы редактируемыми проводами'
        convert.onclick = () => edit((p) => wireNamedNet(p, label.id))
        panel.append(convert)
      }
    }
    if (wire) {
      const auto = document.createElement('button')
      auto.textContent = 'Проложить заново'
      auto.id = 'reroute'
      auto.onclick = () =>
        edit((p) => {
          const w = p.wires.find((w) => w.id === selected)!
          w.bends = route(p, w)
          delete w.manual
        })
      const help = document.createElement('p')
      help.textContent = 'Тяните сегмент или угол. Двойной щелчок добавляет точку, правая кнопка удаляет её.'
      panel.append(auto, help)
    }
  }
  if (c?.part) {
    const summary = document.createElement('p')
    const part = c.part
    const rows = passportRows(part)
    const details = document.createElement('button')
    details.textContent = 'Паспорт и выводы…'
    details.onclick = () => browsePart(part, c.id)
    summary.textContent = [
      part.marking,
      part.purpose,
      part.package.name,
      ...['Питание от, В', 'Питание до, В', 'Доступ, нс']
        .filter((k) => rows.has(k))
        .map((k) => k + ' ' + rows.get(k)),
    ].join(' · ')
    const title = document.createElement('h2')
    title.textContent = 'Настройки экземпляра'
    el('properties').append(summary, details, title)
  }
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
  if (c && !c.part?.behavior.parameters && ['Q', 'D', 'LED', 'X'].includes(c.model)) {
    el('properties').append(modelPicker(project, c, edit))
    const r = project.resources.find((r) => r.id === c.modelResource)
    if (r) {
      const note = document.createElement('small')
      note.textContent = r.source
      el('properties').append(note)
    }
  }
  if (c) {
    const owner = document.createElement('button')
    owner.id = 'owner'
    owner.textContent = c.lab ? 'Стенд → В устройство' : 'Устройство → На стенд'
    owner.onclick = () =>
      edit((p) => {
        const part = p.components.find((x) => x.id === c.id)!
        if (part.lab) delete part.lab
        else part.lab = true
      })
    el('properties').append(owner)
  }
  if (c && (c.part || retro.includes(c.model) || busGates.includes(c.model) || c.model === 'V')) {
    const button = document.createElement('button')
    button.id = 'edit-pins'
    button.textContent = 'Метки выводов…'
    button.onclick = () => editPinLabels(project, c, edit)
    el('properties').append(button)
  }
  if (c?.model === 'TTL') {
    if (standaloneGate(c))
      el('properties').append(
        'Для измерения задержек выберите переходный процесс. На шине Z80 используются логические уровни.',
      )
    if (c.part?.behavior.kind.startsWith('count'))
      el('properties').append(
        'Подключите генератор к счётчику, а один из выходов к CLK процессора. Входы управления задайте через VCC, GND или логический вход.',
      )
  }
  if (c?.model === 'FLOPPY')
    el('properties').append(
      'Выберите дискету в панели управления после включения. SEL0…3 активны при нуле. Соедините одноимённые линии с контроллером и подайте SIDE.',
    )
  else if (c?.model === 'FDC')
    el('properties').append(
      'Подключите шину данных, адреса регистров, выбор, чтение, запись, сброс и стенд дисководов. Проверьте назначение вывода 40 по карточке микросхемы.',
    )
  else if (c?.model === 'SCAN')
    el('properties').append(
      'Функциональный модуль. PCLK = 2 × CLK, /RESET, /INT, питание. SEL и /REQ выбирают видеочтение по V0…V12. Подведите D0…D7, BORDER0…2 и подключите RGBI.',
    )
  else if (c?.model === 'MATRIX')
    el('properties').append(
      'Входы KA0…KA7 выбирают строки нулём. Пять выходов KD0…KD4 с подтяжкой подайте на буфер с третьим состоянием.',
    )
  else if (c?.model === 'KEMP')
    el('properties').append('Нажатие даёт ноль на контакте. Подайте сигналы на инвертирующий буфер К555АП3.')
  else if (c?.model === 'PSG')
    el('properties').append(
      'Подключите CLOCK, /RESET, SEL, A8, A9, BDIR, BC2, BC1 и шину DA. Поддерживаются три тона с фиксированной громкостью. Прибор для выхода OUT находится в лаборатории.',
    )
  else if (c?.model === 'AUDIO')
    el('properties').append(
      'Подключите SIGNAL к OUT A, B, C микросхемы YM2149F или к выходу Q регистра порта без /OE.',
    )
  else if (c?.model === 'RGB') {
    el('properties').append(
      'Подайте пиксельный такт PCLK, строчную HS и кадровую VS синхронизацию, цвет R, G, B и яркость I. Низкий уровень HS или VS гасит луч. Источники — модуль развёртки, генератор, делители и постоянные уровни.',
    )
  } else if (c && c.model !== 'TTL' && retro.includes(c.model)) {
    const buses = document.createElement('button')
    buses.id = 'z-buses'
    buses.textContent = 'Соединить шины'
    buses.onclick = () => {
      if (
        confirm(
          project.components.some((d) => d.model === 'ZCPU')
            ? 'Соединить одноимённые A0…A15, D0…D7, RD, WR, MREQ, IORQ, M1, INT, CLK, RESET и линии доступа памяти? Логика и память 512К подключаются вручную. Подключите питание, разрешения и выбор памяти отдельно.'
            : 'Назначить метки A, D, CTRL и отдельные A0…A14, D0…D7, RD, WR для разветвителя и микросхем памяти? Занятые метки сохранятся. Одноимённые сети соединятся.',
        )
      )
        edit(labelBuses)
    }
    el('properties').append(buses)
    if (c.part?.behavior.kind.endsWith('512x8'))
      el('properties').append(
        'Подключите A0…A18, D0…D7, /CE, /OE, /WE и питание через «Метки выводов…». Для чтения ПЗУ подайте VCC на /WE.',
      )
    if (c.model === 'ZCPU')
      el('properties').append(
        'CLK и /RESET берутся с генератора лаборатории. Неиспользуемые /WAIT, /NMI и /BUSREQ подключите к VCC.',
      )
    if (c.model === 'DEC138') {
      const pins = c.part!.behavior.ports
      el('properties').append(
        'Пример для двух банков. №' +
          pins.a +
          ' → A15, №' +
          [pins.b, pins.c, pins.g2b].join(', ') +
          ' → GND, №' +
          pins.g1 +
          ' → VCC, №' +
          pins.g2a +
          ' → MREQ. /Y0 и /Y1 идут на /CE памяти.',
      )
    }
    if (c.model === 'DEC')
      el('properties').append('Адреса и размеры в десятичной системе. Размер 0 отключает выход.')
    if (c.model === 'KEY' || c.model === 'ZIO')
      el('properties').append('IN читает символ, следующий порт — готовность. INT активен, пока есть ввод.')
  }
  const imageSpec = c && imageProfile(c)
  if (c && imageSpec) {
    const flash = imageSpec.format === 'flash'
    const rom = imageSpec.format === 'bin'
    const { capacity } = imageSpec
    const label = document.createElement('label')
    label.textContent = rom
      ? 'Двоичное ПЗУ · BIN / ROM'
      : flash
        ? c.model === 'PICO2'
          ? 'Pico 2 · BIN RV32IM в SRAM'
          : 'Pico · BIN с таблицей векторов'
        : 'Intel HEX'
    const images = document.createElement('select')
    images.setAttribute('aria-label', rom ? 'Образ ПЗУ' : 'Образ Flash')
    images.add(new Option(rom ? 'Нет ПЗУ' : 'Нет прошивки', ''))
    for (const image of project.resources.filter(
      (r) => r.type === 'image' && r.size + (c.imageOffset ?? 0) <= capacity,
    ))
      images.add(new Option(image.name + ' · ' + image.size + ' Б · ' + image.sha256.slice(0, 8), image.id))
    images.value = c.firmware ?? ''
    images.onchange = () =>
      edit((p) => {
        const part = p.components.find((x) => x.id === c.id)!
        if (images.value) part.firmware = images.value
        else delete part.firmware
      })
    el('properties').append(images)
    const input = document.createElement('input')
    input.type = 'file'
    input.id = rom ? 'rom-file' : 'firmware'
    input.accept = rom ? '.bin,.rom' : flash ? '.bin' : '.hex,.ihex'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      const current = project
      try {
        const image = await (rom
          ? binaryROM(file, Math.max(capacity, 65536))
          : flash
            ? binaryROM(file, capacity, c.model === 'PICO2' ? 'RP2350 RISC-V' : 'RP2040')
            : firmware(file))
        if (project !== current) return
        if (image.size + (c.imageOffset ?? 0) > capacity)
          throw Error(
            'Размер образа превышает ' + (capacity - (c.imageOffset ?? 0)) + ' байт с учётом смещения',
          )
        edit((p) => {
          const existing = p.resources.find((r) => r.sha256 === image.sha256)
          if (!existing) p.resources.push(image)
          p.components.find((x) => x.id === c.id)!.firmware = (existing ?? image).id
        })
      } catch (err) {
        fail(err)
      }
    }
    label.append(input)
    el('properties').append(label)
    if (c.part?.behavior.kind === 'flash512x8')
      prop('Смещение образа, байт', c.imageOffset ?? 0, '', (p, n) => {
        const part = p.components.find((x) => x.id === c.id)!
        if (n === 0) delete part.imageOffset
        else part.imageOffset = n
      })
    if (rom)
      prop('Заполнение (0–255)', c.fill ?? 255, '', (p, n) => {
        const part = p.components.find((x) => x.id === c.id)!
        if (n === 255) delete part.fill
        else part.fill = n
      })
    el('properties').append('Образ сохраняется в файлах проекта.')
  }
  if (c?.model === 'HEAT')
    el('properties').append('5 В · EN = 1 включает ключ. TEMP → ADC0–ADC5, 0,5 В + 40 мВ/°C.')
  if (c?.model === 'LCD') el('properties').append('Запись 4 бит · R/W на GND · питание 5 В')
  if (c?.hdl) {
    const source = document.createElement('textarea')
    source.id = 'hdl-source'
    source.setAttribute('aria-label', 'Исходник Verilog или VHDL')
    source.rows = 10
    source.spellcheck = false
    source.style.width = '100%'
    source.value = c.hdl.source
    source.oninput = () => {
      report.textContent = 'Чтобы применить изменения, нажмите «Синтезировать» до выхода из свойств.'
    }
    const apply = document.createElement('button')
    apply.textContent = 'Синтезировать'
    apply.id = 'hdl-apply'
    const report = document.createElement('p')
    report.setAttribute('role', 'status')
    report.textContent =
      c.hdl.gates.length +
      ' вентилей · 4 триггера · Q = 0 при включении. Фронт CLK, синхронный RST. Физические задержки не проверены.'
    const upload = document.createElement('input')
    upload.type = 'file'
    upload.id = 'hdl-file'
    upload.accept = '.v,.vhd,.vhdl'
    upload.setAttribute('aria-label', 'Загрузить Verilog или VHDL')
    const metadata = document.createElement('div')
    const field = (name: string, value: string, maxLength: number) => {
      const label = document.createElement('label')
      const input = document.createElement('input')
      input.maxLength = maxLength
      input.value = value
      label.append(name, input)
      metadata.append(label)
      return input
    }
    let file = c.hdl.origin?.file
    const caption = document.createElement('strong')
    caption.textContent = file ?? ''
    metadata.append(caption)
    const author = field('Источник HDL', c.hdl.origin?.source ?? '', 256)
    const license = field('Лицензия HDL', c.hdl.origin?.license ?? '', 160)
    metadata.hidden = !file
    upload.onchange = async () => {
      const next = upload.files?.[0]
      if (!next) return
      upload.disabled = apply.disabled = source.disabled = true
      try {
        if (next.size > 16384 || !/^[^/\\:\x00-\x1f]{1,155}\.(v|vhd|vhdl)$/i.test(next.name))
          throw Error('Выберите файл .v, .vhd или .vhdl до 16 КиБ.')
        const code = new TextDecoder('utf-8', { fatal: true }).decode(await next.arrayBuffer())
        const preview = synthesize(code, { file: next.name, source: next.name, license: '—' })
        source.value = code
        caption.textContent = file = next.name
        author.value = file
        license.value = ''
        metadata.hidden = false
        report.textContent =
          preview.gates.length +
          ' вентилей. CLK, RST, EN и Q0…Q3. Укажите лицензию и нажмите «Синтезировать».'
      } catch (e) {
        report.textContent = String(e)
      } finally {
        upload.value = ''
        upload.disabled = apply.disabled = source.disabled = false
      }
    }
    apply.onclick = () => {
      try {
        if (file && (!author.value.trim() || !license.value.trim()))
          throw Error('Укажите источник и лицензию HDL.')
        const hdl = synthesize(
          source.value,
          file ? { file, source: author.value.trim(), license: license.value.trim() } : undefined,
        )
        edit((p) => {
          p.components.find((x) => x.id === c.id)!.hdl = hdl
        })
      } catch (e) {
        report.textContent = String(e)
      }
    }
    el('properties').append('Verilog или VHDL · CLK, RST, EN, Q0…Q3', upload, metadata, source, apply, report)
  }
  if (c?.model === 'FF') el('properties').append(' · начальный выход Q = 0')
  if (c)
    for (const key of Object.keys(c.params)) {
      const [name, unit] =
        c.model === 'HEAT' && key === 'resistance'
          ? ['Сопротивление нагревателя', 'Ом']
          : c.model === 'X'
            ? [key, catalog[key[0]].unit]
            : (params[key] ?? ['Номинал', catalog[c.model].unit])
      prop(
        name,
        c.params[key],
        key === 'offset' ? catalog[c.model].unit : unit,
        (p, n) => (p.components.find((x) => x.id === c.id)!.params[key] = n),
      )
    }
  el('settings').replaceChildren()
  const exp = project.experiments[0]
  const cpu = project.components.some(poweredModel)
  document.body.classList.toggle('has-mcu', cpu)
  el('analysis-heading').textContent = cpu ? 'Устройство' : 'Расчёт'
  el('operate').hidden = exp.mode !== 'tran' || cpu
  field('run').disabled = cpu
  field('mode').disabled = cpu
  field('variants').disabled = cpu || !!worker
  const hasLogic = project.components.some((c) => logic.includes(c.model))
  for (const option of el('mode').querySelectorAll('option'))
    option.disabled = hasLogic && option.value !== 'tran'
  instructions(project)
  if (cpu) {
    const missing =
      c && imageProfile(c) && !c.firmware ? c : project.components.find((x) => imageProfile(x) && !x.firmware)
    el('settings').textContent = missing
      ? 'Выберите ' +
        missing.id +
        ' и загрузите ' +
        (imageProfile(missing)!.format === 'bin'
          ? 'BIN'
          : imageProfile(missing)!.format === 'flash'
            ? missing.model === 'PICO2'
              ? 'BIN RV32IM'
              : 'Pico · BIN с таблицей векторов'
            : 'Intel HEX') +
        '.'
      : project.components.some((x) => imageProfile(x))
        ? 'Образ загружен. Включите питание.'
        : 'Добавьте процессор и память или микроконтроллер.'
  } else if (hasLogic && exp.mode !== 'tran')
    el('settings').textContent = 'Для логики выберите переходный процесс.'
  if (!cpu && exp.mode !== 'op') {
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
  const lab = tool.startsWith('add:lab:')
  const model = tool.slice(lab ? 8 : 4)
  group.clear()
  edit((p) => {
    if (model === 'part' && pendingPart) {
      const part = pendingPart
      const kind = binding[part.behavior.kind]
      selected = next(p, ['NAND4', 'DEC138', 'TTL'].includes(kind) ? 'DD' : kind)
      p.components.push({
        id: selected,
        model: kind,
        part,
        offsets: offsets(part),
        turn: 0,
        ...at,
        params: { ...catalog[kind].defaults },
      })
      return
    }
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
    p.components.push({
      id: selected,
      model,
      ...(lab ? { lab: true as const } : {}),
      turn: 0,
      ...at,
      ...(model === 'HDL' ? { hdl: synthesize(counterSource) } : {}),
      params: { ...catalog[model].defaults },
    })
  })
  choose('select')
}
function ids() {
  return group.size ? group : new Set([selected])
}
function nameNet(key: string) {
  const existing = project.labels.find((l) => l.at === key)
  const text = prompt(
    'Имя сети. Одинаковые имена соединяют цепи. Пустое поле снимает метку.',
    existing?.text ?? '',
  )?.trim()
  if (text === undefined) return
  if (
    text !== existing?.text &&
    (['GND', 'VCC'].includes(text) || project.labels.some((l) => l.at && l.text === text)) &&
    !confirm('Соединить ' + key + ' с сетью ' + text + '?')
  )
    return
  edit((p) => {
    p.labels = p.labels.filter((l) => l.at !== key)
    if (text) p.labels.push({ id: existing?.id ?? next(p, 'NET'), at: key, text, ...endpoints(p).get(key)! })
  })
}
type WireDrag = { path: Point[]; index: number; corner: boolean }
function dragWire(p: Project, drag: WireDrag, at: Point) {
  const w = p.wires.find((w) => w.id === selected)!
  w.bends = (drag.corner ? moveCorner : moveSegment)(drag.path, drag.index, at)
  w.manual = true
}
sheet.oncontextmenu = (e) => {
  const which = (e.target as SVGElement).dataset.bend
  if (!which || document.body.classList.contains('operating')) return
  e.preventDefault()
  edit((p) => {
    const w = p.wires.find((w) => w.id === selected)!
    w.bends = deleteCorner(pathOf(w, endpoints(p)), Number(which))
    w.manual = true
  })
}
let gesture:
  | {
      unit?: number
      wire?: WireDrag
      kind: 'move' | 'pan' | 'frame'
      at: Point
      x: number
      y: number
      view: Project['view']
    }
  | undefined
let space = false
// SVG nodes are replaced after selection, so native dblclick may lose its target.
let lastPress = { id: '', time: -Infinity, x: 0, y: 0 }
sheet.onpointerdown = (e) => {
  if (document.body.classList.contains('operating')) {
    if (!powered || e.button !== 1) return
    e.preventDefault()
    gesture = { kind: 'pan', at: point(e), x: e.clientX, y: e.clientY, view: { ...currentView() } }
    sheet.setPointerCapture(e.pointerId)
    return
  }
  if (e.button === 2) return
  const hit = (e.target as Element).closest<SVGElement>('[data-id],[data-pin]')?.dataset
  const pan = e.button === 1 || space
  const at = point(e)
  let wire: WireDrag | undefined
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
        if (!from && key && endpoints(project).has(key)) start = key
        bends = []
        render()
        return
      }
      if (start) {
        if (bends.length >= 32) return status('До 32 изгибов на провод. Поставьте промежуточный узел.', true)
        bends.push(at)
      }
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
    const line = project.wires.find((w) => w.id === id)
    if (line) {
      const path = pathOf(line, endpoints(project))
      const { index } = nearestSegment(path, at)
      wire = { path, index: hit?.bend ? Number(hit.bend) : index, corner: !!hit?.bend }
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
      if (wire && !wire.corner) {
        const { path, index } = wire
        const { pos } = nearestSegment(path, at)
        edit((p) => {
          const w = p.wires.find((w) => w.id === id)!
          w.bends = orthogonal([...path.slice(0, index + 1), pos, ...path.slice(index + 1)]).slice(1, -1)
          w.manual = true
        })
      } else if (!wire) editNominal(e)
      return
    }
    if (!group.has(id)) group.clear()
    selected = id
  }
  gesture = {
    unit:
      hit?.unit !== undefined &&
      !group.size &&
      (project.components.find((c) => c.id === selected)?.offsets?.length ?? 0) > 1
        ? Number(hit.unit)
        : undefined,
    wire,
    kind: pan ? 'pan' : selected ? 'move' : 'frame',
    at,
    x: e.clientX,
    y: e.clientY,
    view: { ...project.view },
  }
  sheet.setPointerCapture(e.pointerId)
  if (!pan) render()
}
function drag(p: Project, g: NonNullable<typeof gesture>, at: Point) {
  if (g.wire) return dragWire(p, g.wire, at)
  const dx = at.x - g.at.x,
    dy = at.y - g.at.y
  if (g.unit === undefined) return translate(p, ids(), dx, dy)
  const c = p.components.find((c) => c.id === selected)!
  const delta = turnPoint({ x: dx, y: dy }, 4 - c.turn)
  const pos = c.offsets![g.unit]
  pos.x += delta.x
  pos.y += delta.y
  const keys = c.part!.sections[g.unit].pins.map((pin) => c.id + '.' + roleOf(c.part!, pin.number))
  reroute(p, new Set(keys), dx, dy)
}
sheet.onpointermove = (e) => {
  const at = point(e)
  if (!gesture) {
    if (start) {
      const a = terminals(project).find((q) => q.key === start)!
      const pin = (e.target as SVGElement).dataset.pin
      const preview = pin
        ? pathOf(
            {
              id: '',
              a: start,
              b: pin,
              bends: route(project, { id: '', a: start, b: pin, bends: [] }, bends),
            },
            endpoints(project),
          )
        : orthogonal([a, ...bends, at])
      sheet.querySelector('.preview')?.remove()
      sheet.insertAdjacentHTML(
        'beforeend',
        `<polyline class="wire preview" points="${preview.map((q) => q.x + ',' + q.y).join(' ')}"/>`,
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
    const view = {
      x: bounded(x + (g.x - e.clientX) / zoom),
      y: bounded(y + (g.y - e.clientY) / zoom),
      zoom,
    }
    if (powered) deviceView = view
    else project.view = view
    viewport(view)
  } else if (g.kind === 'move') {
    const copy = cloneProject()
    drag(copy, g, at)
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
  if (g.kind === 'pan') return
  const at = point(e)
  if (g.kind === 'move' && (at.x !== g.at.x || at.y !== g.at.y)) edit((p) => drag(p, g, at))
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
  if (document.body.classList.contains('operating')) return
  paint()
}
function editNominal(e: PointerEvent) {
  const input = el('properties').querySelector<HTMLInputElement>('input:not([type=file])')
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
  if (!powered && document.body.classList.contains('operating')) return
  e.preventDefault()
  const rect = sheet.getBoundingClientRect(),
    v = powered ? (deviceView ??= fittedView()) : project.view
  const z = Math.min(4, Math.max(minZoom, v.zoom * (e.deltaY > 0 ? 0.8 : 1.25)))
  v.x = bounded(v.x + (e.clientX - rect.left - rect.width / 2) * (1 / v.zoom - 1 / z))
  v.y = bounded(v.y + (e.clientY - rect.top - rect.height / 2) * (1 / v.zoom - 1 / z))
  const versionChanged = !powered && v.zoom < 0.25 !== z < 0.25
  v.zoom = z
  if (versionChanged) revisionLabel()
  viewport(v)
}
sheet.ondragover = (e) => e.preventDefault()
sheet.ondrop = (e) => {
  if (document.body.classList.contains('operating')) return
  e.preventDefault()
  const model = e.dataTransfer?.getData('application/x-polden')
  if (model && Object.hasOwn(catalog, model) && !catalog[model].requiresPart) {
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
    if (field('run').disabled) {
      el('power').click()
      return
    }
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
  if (e.code === 'Backspace' && start && bends.length) {
    e.preventDefault()
    bends.pop()
    paint()
    return
  }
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
  const count = field('parallel')
  count.value = '1'
  el('parallel-label').hidden = !start || !!bends.length
  const pairs = () => {
    const pins = terminals(project).map((t) => t.key)
    const series = (key: string) => pins.slice(pins.indexOf(key), pins.indexOf(key) + count.valueAsNumber)
    const a = series(start),
      b = series(list.value)
    return a.map((key, i) => [key, b[i]])
  }
  const preview = () => {
    const group = pairs()
    const invalid =
      !!start &&
      (!count.validity.valid ||
        !group.length ||
        group.length !== count.valueAsNumber ||
        group.some(
          ([a, b]) =>
            !b ||
            a === b ||
            a.split('.')[0] !== start.split('.')[0] ||
            b.split('.')[0] !== list.value.split('.')[0],
        ) ||
        new Set(group.flat()).size !== group.length * 2)
    field('apply').disabled = invalid
    el('pair-list').textContent = invalid
      ? 'Выберите разные выводы в пределах компонентов'
      : start && group.length > 1
        ? group.map((pair) => pair.join(' ↔ ')).join(' · ')
        : ''
  }
  count.oninput = list.onchange = preview
  preview()
  el('name-net').hidden = !!start
  el('name-net').onclick = () => {
    dialog.close()
    nameNet(list.value)
  }
  el('apply').onclick = () => {
    dialog.close()
    if (start && count.valueAsNumber > 1) {
      const rows = pairs()
      edit((p) => {
        for (const [a, b] of rows) connect(p, a, b)
      })
      choose('select')
      return
    }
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
  if (part.requiresPart || ['ZIO', 'ZGEN', 'RGB', 'AUDIO'].includes(model)) continue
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
    reroute(p, new Set([c.id]))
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
  const pts = [...project.components, ...terminals(project), ...project.wires.flatMap((w) => w.bends)]
  for (const c of project.components)
    if (c.part) {
      for (const b of sectionBoxes(c)) pts.push({ x: b.left, y: b.top }, { x: b.right, y: b.bottom })
    } else if (c.model === 'LCD' || retro.includes(c.model)) {
      const [w, h] = c.model === 'LCD' ? [160, 100] : retroSize(c.model)
      const dx = c.turn % 2 ? h : w,
        dy = c.turn % 2 ? w : h
      pts.push({ x: c.x - dx, y: c.y - dy }, { x: c.x + dx, y: c.y + dy })
    }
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
          minZoom,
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
    if (factor) project.view.zoom = Math.min(4, Math.max(minZoom, project.view.zoom * factor))
    else project.view = fittedView()
    revisionLabel()
    viewport()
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
el('power').onclick = () => {
  stop()
  choose('select')
  selected = ''
  group.clear()
  const cpu = project.components.some(poweredModel)
  const snapshot = cloneProject()
  if (!cpu)
    try {
      selectMode(snapshot, 'tran')
    } catch (error) {
      fail(error)
      return
    }
  const hidden = el('instruments').hidden
  el('instruments').hidden = cpu
  result = undefined
  document.body.classList.add('operating', 'powered')
  document.querySelector('header')!.inert = true
  el('hint').hidden = true

  powered = snapshot
  power(
    snapshot,
    disks,
    (data, view) => {
      result = data ? { ...data, lines: data.lines.filter((l) => !l.id.startsWith('@')) } : undefined
      frame = view
      if (view) paintDevice(view)
      else if (data) {
        indicators(data)
        scope(result, snapshot, highlight)
      } else {
        paint()
        scope(undefined, project, highlight)
      }
    },
    status,
    () => {
      document.body.classList.remove('operating', 'powered')
      document.querySelector('header')!.inert = false
      el('instruments').hidden = hidden
      frame = undefined
      deviceView = undefined
      gesture = undefined
      powered = undefined
      result = undefined
      status('Питание выключено')
      render()
      el('power').focus()
    },
  )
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
el('download').onclick = () => save(false, true)
el('save').onclick = () => save()
el('save-as').onclick = () => save(true)
el('new').onclick = el('create').onclick = () => replace(blank())
el('open').onclick = el('choose').onclick = chooser
el('browse').onclick = async () => {
  const picker = (
    window as Window & { showOpenFilePicker?: (options: object) => Promise<FileSystemFileHandle[]> }
  ).showOpenFilePicker
  if (picker) {
    try {
      const [file] = await picker.call(window, {
        types: [{ description: 'Проект Полдень СИМ', accept: { 'application/json': ['.psim', '.json'] } }],
      })
      await loadProject(() => file.getFile(), file)
      return
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  field('file').click()
}
const closing = el('closing') as HTMLDialogElement
function closeProject() {
  closing.close()
  if (replace(blank(), true)) chooser()
}
el('close').onclick = () => (dirty ? closing.showModal() : closeProject())
el('stay').onclick = () => closing.close()
el('discard').onclick = closeProject
el('save-close').onclick = async () => {
  if (await save()) closeProject()
}
el('import-hex').onclick = () => {
  const input = el('properties').querySelector<HTMLInputElement>('#firmware')
  if (input) input.click()
  else status('Выберите МК на схеме.', true)
}
el('export-values').onclick = () => el('csv').click()
el('export-events').onclick = () => el('events').click()
el('filemenu').ontoggle = () => {
  field('export-values').disabled = !result
  field('export-events').disabled = !result?.events.length
}
el('info').onclick = () => {
  const dialog = el('about-project') as HTMLDialogElement
  const lab = project.components.filter((c) => c.lab).length
  dialog.querySelector('p')!.textContent =
    project.title +
    ' · .psim v' +
    fileVersion(project) +
    ' · Устройство ' +
    (project.components.length - lab) +
    ' · Стенд ' +
    lab +
    ' · Файлы ' +
    project.resources.length +
    ' · ' +
    project.models.engine
  showPassport(project, edit)
  dialog.showModal()
}
el('import').onclick = () => {
  el('library').click()
  el('import-spice').click()
}
el('pcb-transfer').onclick = () => {
  try {
    const data = transfer(project)
    if (!data.parts.length) throw Error('Нет позиций устройства для передачи на плату')
    const dialog = el('pcb') as HTMLDialogElement
    const frame = dialog.querySelector('iframe')!
    const suite = document.getElementById('platform-home')?.dataset
    const local = new URL('pcb.html', location.href)
    let target = suite?.pcb && suite.sim && new URL(suite.sim).origin === location.origin && navigator.onLine
      ? new URL(suite.pcb)
      : local
    let fallback: number | undefined
    let files: MessagePort | undefined
    const stop = () => {
      clearTimeout(fallback)
      window.removeEventListener('message', ready)
    }
    function ready(e: MessageEvent) {
      if (e.source !== frame.contentWindow || e.origin !== target.origin || e.data !== 'polden.pcb.ready') return
      stop()
      const channel = new MessageChannel()
      files = channel.port1
      files.onmessage = ({ data: file }) => {
        if (!dialog.open || typeof file?.text !== 'string' || typeof file.title !== 'string') return
        if (['.ppcb', '.csv', '.fshape', '.kicad_pcb'].includes(file.extension))
          download(file.text, file.title + file.extension)
      }
      frame.contentWindow?.postMessage(data, target.origin, [channel.port2])
    }
    window.addEventListener('message', ready)
    dialog.onclose = () => {
      stop()
      files?.close()
    }
    if (target.origin !== location.origin) {
      // The SIM offline bundle also contains the complete board editor.
      fallback = window.setTimeout(() => {
        target = local
        frame.src = local.href
      }, 5000)
    }
    frame.src = target.href
    dialog.showModal()
  } catch (e) {
    fail(e)
  }
}
el('device-only').onclick = () => {
  const p = cloneProject()
  remove(p, new Set(p.components.filter((c) => c.lab).map((c) => c.id)))
  download(serialize(p), p.title + ' — устройство.psim')
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-lab]')) {
  button.onclick = (e) => {
    choose('add:lab:' + button.dataset.lab)
    if (!e.detail) place({ x: snap(project.view.x), y: snap(project.view.y) })
  }
}
let fileRequest = 0
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-example]'))
  button.onclick = () =>
    loadProject(async () => {
      const response = await fetch('Examples/' + button.dataset.example!)
      if (!response.ok) throw Error('Не удалось открыть пример.')
      return response.blob()
    })
field('file').onchange = () => {
  const file = field('file').files?.[0]
  field('file').value = ''
  if (file) loadProject(async () => file)
}
async function loadProject(read: () => Promise<Blob>, source?: FileSystemFileHandle) {
  const request = ++fileRequest,
    initial = revision
  try {
    const file = await read()
    if (file.size > maxBytes) throw new Error('Файл больше 2 МиБ')
    const loaded = await open(await file.arrayBuffer())
    if (request !== fileRequest || revision !== initial || document.body.classList.contains('operating'))
      return
    if (replace(loaded)) {
      handle = source
      remember(loaded)
    }
  } catch (err) {
    if (request === fileRequest && revision === initial) {
      el('project-error').textContent = (err as Error).message
      status((err as Error).message, true)
    }
  }
}
document.addEventListener('click', (e) =>
  document.querySelectorAll<HTMLDetailsElement>('details:not(#pin-list)').forEach((d) => {
    if (!d.querySelector('summary')!.contains(e.target as Node)) d.open = false
  }),
)
new ResizeObserver(() => {
  viewport(currentView())
  draw()
}).observe(el('board'))
render()
if (embedded) {
  for (const id of ['new', 'open', 'choose', 'close', 'pcb-transfer']) el(id).hidden = true
  deviceEditor(
    async (bytes) => {
      const loaded = bytes ? await open(bytes.slice().buffer) : blank()
      if (!replace(loaded)) throw Error('Не удалось открыть схему')
    },
    () => {
      if (document.body.classList.contains('operating')) throw Error('Сначала выключите питание')
      return serialize(project)
    },
  )
} else chooser()
el('offline').onclick = async () => {
  try {
    if (!navigator.serviceWorker) throw Error('Для офлайн-работы откройте СИМ на localhost или по HTTPS')
    el('offline-state').textContent = 'Сохранение…'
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
      (el('offline-state').textContent = registration.waiting
        ? 'Обновление готово. Закройте вкладки СИМ для установки.'
        : 'Офлайн-копия готова'),
    )
  } catch (err) {
    el('offline-state').textContent = (err as Error).message
    fail(err)
  }
}
