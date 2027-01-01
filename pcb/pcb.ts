import { align, graphics, bounds } from './profiles'
import { display } from './viewport'
import { compareBoard } from './compare'
import { installOffline } from '../shared/install'
import { BoardHistory } from './history'
import { drafts, checkpoint, forget } from './drafts'
import { dimensions, geometryEditor } from './geometry-editor'
import { workspace, action, showInspector } from './workspace'
import { cursor, focusPoint, grid, fit, snap, typing, viewport } from './viewport'
import type { Point } from './copper'
import { blank, component, properties, removeParts, nextRef, network } from './project'
import { deviceEditor, embedded } from '../shared/device-editor'
import { exportBoard, readRouting } from './kicad'
import { reconnect } from './angles'
import { contactGroup, resolveTracks, routed } from './copper'
import { routing } from './routing'
import { geometry, housingModel } from './mechanical'
import { footprints } from '../components/footprints'
import { manualPads, place, type Item, assign, bom, checkBoard, netName, type Board } from './board'
import { readPads } from '../components/kicad'
const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
const ref = el('ref') as HTMLSelectElement,
  net = el('net') as HTMLSelectElement
let board: Board
const router = routing(
  () => board,
  (b) => {
    board = b
    draw()
  },
  draw,
)
function editFootprint(item: Item, change: (copy: Item) => void) {
  if (
    item.locked ||
    router.active() ||
    ('tracks' in board && board.tracks.some((t) => t.from.ref === item.ref || t.to.ref === item.ref))
  )
    throw Error(
      'Перед сменой посадочного места снимите фиксацию, завершите прокладку и удалите дорожки этой позиции',
    )
  const copy = structuredClone(item)
  change(copy)
  Object.assign(item, copy)
}
const selected = () => board.parts[ref.selectedIndex]
function svg(tag: string, attrs: Record<string, string | number>, parent: Element = el('board')) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [a, b] of Object.entries(attrs)) node.setAttribute(a, String(b))
  parent.append(node)
  return node
}
const patterns = el('patterns') as HTMLSelectElement
let inspected: Item | undefined
function choices() {
  const item = selected(),
    query = field('pattern').value.toLowerCase().replace(',', '.')
  const required = manualPads(item) && item.layout ? undefined : item.footprint?.split(':').at(-1)
  const grouped = new Map<string, HTMLOptGroupElement>()
  patterns.replaceChildren()
  for (const f of footprints) {
    if (
      f.pads.length !== item.pins.length ||
      (required && required !== f.name) ||
      !(f.family + ' ' + f.name).toLowerCase().includes(query)
    )
      continue
    let group = grouped.get(f.family)
    if (!group) {
      group = document.createElement('optgroup')
      group.label = f.family
      grouped.set(f.family, group)
      patterns.append(group)
    }
    const option = new Option(f.name, f.name)
    option.title = f.name
    group.append(option)
  }
  const prev = item.footprint?.split(':').at(-1)
  if (prev) patterns.value = prev
  if (patterns.length === 1) patterns.selectedIndex = 0
  preview()
}
function preview() {
  const f = footprints.find((f) => f.name === patterns.value)
  const scene = el('preview')
  scene.replaceChildren()
  scene.toggleAttribute('hidden', !f)
  field('place').disabled = !f
  el('place-error').textContent = ''
  if (!f) {
    el('pattern-info').textContent = patterns.length
      ? 'Выберите посадочное место. Сверьте нумерацию и шаг по чертежу.'
      : 'Нет совпадений по фильтру, числу контактов и заданному посадочному месту.'
    return
  }
  const xs = f.pads.map((p) => p.x),
    ys = f.pads.map((p) => p.y)
  const width = Math.max(...xs) - Math.min(...xs),
    height = Math.max(...ys) - Math.min(...ys)
  el('pattern-info').textContent =
    f.name +
    ' · ' +
    f.pads.length +
    ' конт. · между крайними центрами ' +
    +width.toFixed(3) +
    ' × ' +
    +height.toFixed(3) +
    ' мм. Проверьте по чертежу детали.'
  scene.setAttribute(
    'viewBox',
    [Math.min(...xs) - 1.5, Math.min(...ys) - 1.5, width + 3, height + 3].join(' '),
  )
  const radius = f.name.includes('P1.00mm') || f.name.includes('P1.27mm') ? 0.44 : 0.62
  for (const { pad, x, y } of f.pads) {
    svg('circle', { cx: x, cy: y, r: radius, fill: pad === '1' ? '#ffcd43' : '#c3d6c9' }, scene)
    svg(
      'text',
      { x, y: y + radius * 0.3, fill: '#143b36', 'font-size': radius * 0.93, 'text-anchor': 'middle' },
      scene,
    ).textContent = pad
  }
}
function inspect(item: Item) {
  inspected = item
  field('pattern').value = ''
  const map = el('pin-map')
  map.replaceChildren()
  if (manualPads(item)) {
    for (const p of item.pins) {
      const label = document.createElement('label')
      label.textContent = p.label + ' · ' + netName(board, p.net)
      const select = document.createElement('select')
      select.append(new Option('№', ''), ...item.pins.map((_, i) => new Option(String(i + 1), String(i + 1))))
      select.value = p.pad ?? ''
      label.append(select)
      map.append(label)
    }
  }
  choices()
}
el('catalog').addEventListener('toggle', () => {
  if (selected() && el('catalog').hasAttribute('open') && inspected !== selected()) inspect(selected())
})
field('pattern').oninput = choices
patterns.onchange = preview
el('place').onclick = () => {
  const f = footprints.find((f) => f.name === patterns.value)
  if (!f) return
  const item = selected()
  try {
    const mapping = Array.from(el('pin-map').querySelectorAll('select'), (s) => Number(s.value))
    editFootprint(item, (copy) => place(copy, f, mapping.length ? mapping : undefined))
    inspected = undefined
    draw()
    el('status').textContent = item.ref + ' · ' + f.name + ' · сверено площадок ' + f.pads.length
  } catch (e) {
    el('place-error').textContent = (e as Error).message
  }
}

const selection = new Set<string>()
const scene = document.querySelector<SVGSVGElement>('#board')!
function select(ids: Iterable<string>, focus?: string) {
  selectedPad = ''
  mechanicalFocus = ''
  field('tracks').value = ''
  selection.clear()
  for (const id of ids) selection.add(id)
  ref.value = focus && selection.has(focus) ? focus : ([...selection][0] ?? '')
}
function toggle(ids: string[], extend: boolean) {
  const next = extend ? new Set(selection) : new Set<string>()
  for (const id of ids) {
    if (next.has(id)) next.delete(id)
    else next.add(id)
  }
  select(next, ids[0])
}
function targetOf(e: MouseEvent) {
  const node = (e.target as Element).closest<SVGElement>('[data-pad],[data-ref]')
  return node?.dataset.ref ?? node?.dataset.pad?.split('.')[0]
}
function moveParts(parts: Item[], preview = false) {
  try {
    const next = reconnect(board, parts, router.mode())
    if (parts.some((p, i) => board.parts[i].locked && p !== board.parts[i]))
      throw Error('Снимите фиксацию позиции')
    if (preview && 'tracks' in next && next.tracks.length) {
      resolveTracks(next).tracks.forEach((track, i) => {
        if (!selection.has(track.from.ref) && !selection.has(track.to.ref)) return
        scene
          .querySelector('[data-track="' + i + '"]')
          ?.setAttribute('d', track.points.map((p, j) => (j ? 'L' : 'M') + p.x + ' ' + p.y).join(' '))
      })
    }
    if (preview) {
      router.validate(next, selection)
      el('route-info').classList.remove('conflict')
      el('route-info').textContent = 'Отпустите для перемещения · Esc — отмена'
    } else {
      const validated = checkBoard(next)
      router.validate(validated)
      board = validated
      draw()
    }
  } catch (e) {
    if (!preview) draw()
    el('route-info').classList.add('conflict')
    el('route-info').textContent = '⚠ ' + (e as Error).message
  }
}
function translated(dx: number, dy: number) {
  return board.parts.map((p) =>
    selection.has(p.ref) ? { ...p, x: +(p.x + dx).toFixed(4), y: +(p.y + dy).toFixed(4) } : p,
  )
}
function rotate() {
  if (router.active() || !selection.size) return
  const parts = board.parts.filter((p) => selection.has(p.ref))
  if (parts.some((p) => p.locked || !p.layout))
    return error(Error('Снимите фиксацию и проверьте посадочные места'))
  moveParts(
    board.parts.map((p) =>
      selection.has(p.ref) ? { ...p, layout: p.layout!.map(({ pad, x, y }) => ({ pad, x: -y, y: x })) } : p,
    ),
  )
}
function marquee(start: Point, extend: boolean) {
  const rect = svg('rect', { fill: '#50dfdb', 'fill-opacity': 0.15, stroke: '#94fff9', 'stroke-width': 0.3 })
  let ids: string[] = []
  return {
    move(p: Point) {
      const x = Math.min(p.x, start.x),
        y = Math.min(p.y, start.y)
      const width = Math.abs(p.x - start.x),
        height = Math.abs(p.y - start.y)
      for (const [k, v] of Object.entries({ x, y, width, height })) rect.setAttribute(k, String(v))
      ids = board.parts
        .filter((part) => part.x >= x && part.x <= x + width && part.y >= y && part.y <= y + height)
        .map((part) => part.ref)
    },
    end(commit: boolean, cancelled: boolean) {
      rect.remove()
      if (cancelled) return
      if (commit || !extend) toggle(commit ? ids : [], extend)
      draw()
    },
  }
}
const mechanics = geometryEditor(
  () => board,
  (next) => {
    const resize = next.width !== board.width || next.height !== board.height
    board = next
    fillGeometry()
    field('cad').disabled = field('save').disabled = false
    draw()
    if (resize) fit()
  },
  draw,
  svg,
)
let handleIndex = 0
let selectedPad = '',
  mechanicalFocus = ''
let pointer: PointerEvent | undefined
let placing = false
function chooseHover() {
  if (!pointer) return
  const id = targetOf(pointer)
  const target = (pointer.target as Element).closest<SVGElement>('[data-track]')
  if (id) {
    if (!selection.has(id)) select([id])
    ref.value = id
    field('tracks').value = ''
    mechanicalFocus = ''
    selectedPad = (pointer.target as Element).closest<SVGElement>('[data-pad]')?.dataset.pad || ''
    draw()
  } else if (target) {
    field('tracks').value = target.dataset.track!
    field('tracks').dispatchEvent(new Event('change'))
  }
}
function beginMove(connected: boolean) {
  if (!selected() || router.active() || mechanics.active()) return
  const hasTrack =
    'tracks' in board && board.tracks.some((t) => selection.has(t.from.ref) || selection.has(t.to.ref))
  if (hasTrack && !connected) {
    el('route-info').textContent = 'Есть дорожки. Нажмите G для перестроения или Esc для отмены.'
    return
  }
  if (board.parts.some((p) => selection.has(p.ref) && p.locked)) return error(Error('Снимите фиксацию'))
  placing = true
  el(connected ? 'glide' : 'move').setAttribute('aria-pressed', 'true')
  el('pointer').setAttribute('aria-pressed', 'false')
  el('route-info').textContent = 'Выберите новое положение · Esc — отмена'
}
function stopMove() {
  placing = false
  for (const id of ['move', 'glide']) el(id).setAttribute('aria-pressed', 'false')
}
function position(e: PointerEvent) {
  const at = snap(cursor(e), e)
  return { x: at.x - selected().x, y: at.y - selected().y }
}
scene.addEventListener('pointermove', (e) => {
  pointer = e
  if (!placing) return
  const d = position(e)
  for (const node of scene.querySelectorAll<SVGElement>('[data-ref],[data-pad]')) {
    const item = board.parts.find((p) => p.ref === (node.dataset.ref ?? node.dataset.pad?.split('.')[0]))
    if (item && selection.has(item.ref))
      node.setAttribute('transform', 'translate(' + (item.x + d.x) + ' ' + (item.y + d.y) + ')')
  }
  moveParts(translated(d.x, d.y), true)
})
scene.addEventListener('pointerleave', () => (pointer = undefined))
el('align').onclick = () => {
  if (placing || router.active() || mechanics.active()) return
  try {
    moveParts(align(board.parts, selection, field('alignment').value))
  } catch (e) {
    error(e)
  }
}
let measuring = false,
  origin: Point | undefined
function measure(p: Point) {
  if (!origin) return
  const dx = p.x - origin.x,
    dy = p.y - origin.y
  let marker = scene.querySelector<SVGElement>('#ruler')
  if (!marker)
    marker = svg('polyline', {
      id: 'ruler',
      fill: 'none',
      stroke: '#ffe069',
      'stroke-width': 0.34,
      'pointer-events': 'none',
    })
  marker.setAttribute(
    'points',
    [
      [origin.x, origin.y],
      [p.x, origin.y],
      [p.x, p.y],
      [origin.x, origin.y],
    ].join(' '),
  )
  el('route-info').textContent =
    'ΔX ' +
    display(dx) +
    ' · ΔY ' +
    display(dy) +
    ' · Расстояние ' +
    display(Math.hypot(dx, dy)) +
    ' ' +
    field('units').value +
    ' · Esc — закрыть'
}
function measurePoint(e: PointerEvent) {
  const key = (e.target as Element).closest<SVGElement>('[data-pad]')?.dataset.pad
  if (key) {
    const [ref, id] = key.split('.')
    const part = board.parts.find((p) => p.ref === ref)
    const pad = part?.layout?.find((p) => p.pad === id)
    if (part && pad) return { x: part.x + pad.x, y: part.y + pad.y }
  }
  return snap(cursor(e), e)
}
el('measure').onclick = () => {
  el('pointer').click()
  measuring = true
  el('measure').setAttribute('aria-pressed', 'true')
  el('pointer').setAttribute('aria-pressed', 'false')
  el('route-info').textContent = 'Измерение · укажите две точки или площадки'
}
scene.addEventListener('pointermove', (e) => {
  if (measuring && origin) measure(measurePoint(e))
})
const dragging = viewport((start, e) => {
  if (measuring) {
    const p = measurePoint(e)
    if (origin) {
      measure(p)
      origin = undefined
    } else {
      origin = p
      measure(p)
    }
    return { move() {}, end() {} }
  }
  if (router.active()) return
  if (placing) {
    const d = position(e)
    stopMove()
    moveParts(translated(d.x, d.y))
    return
  }
  const target = e.target as SVGElement
  if (target.dataset.handle && !mechanics.active()) {
    select([])
    handleIndex = Number(target.dataset.index)
    mechanicalFocus = target.dataset.handle
    field('tracks').value = ''
    inspectSelection()
  }
  const geometryDrag = mechanics.begin(start, e)
  if (geometryDrag) return geometryDrag
  if (target.closest('[data-track],[data-anchor]')) return router.drag(start, e)
  const id = targetOf(e),
    extend = e.shiftKey || e.ctrlKey || e.metaKey
  if (!id) return marquee(start, extend)
  const pad = target.closest<SVGElement>('[data-pad]')?.dataset.pad
  if (extend || !selection.has(id)) toggle([id], extend)
  else ref.value = id
  const part = board.parts.find((p) => p.ref === id)!
  const pin = part.pins.find((p) => part.ref + '.' + (p.pad ?? p.role) === pad)
  field('tracks').value = ''
  mechanicalFocus = ''
  selectedPad = pad ?? ''
  if (pin) net.value = String(pin.net)
  draw()
  if (!selection.has(id)) return
  const group = board.parts.filter((p) => selection.has(p.ref))
  if (group.some((p) => p.locked)) {
    error(Error('Позиция зафиксирована'))
    return
  }
  const nodes = Array.from(scene.querySelectorAll<SVGElement>('[data-ref],[data-pad]'))
    .filter((node) => selection.has(node.dataset.ref ?? node.dataset.pad!.split('.')[0]))
    .map((node) => ({ node, original: node.getAttribute('transform') }))
  let dx = 0,
    dy = 0
  return {
    move(p, ev) {
      const at = snap({ x: part.x + p.x - start.x, y: part.y + p.y - start.y }, ev)
      dx = at.x - part.x
      dy = at.y - part.y
      for (const { node, original } of nodes)
        node.setAttribute('transform', 'translate(' + dx + ' ' + dy + ') ' + original)
      field('x').value = String(at.x)
      field('y').value = String(at.y)
      moveParts(translated(dx, dy), true)
    },
    end(commit) {
      if (commit) moveParts(translated(dx, dy))
      else draw()
    },
  }
})
const menu = el('context')
const partMenu = menu.innerHTML
scene.oncontextmenu = (e) => {
  e.preventDefault()
  if (router.active() || mechanics.active() || placing) return
  const nodes = document.elementsFromPoint(e.clientX, e.clientY)
  const choices = new Map<string, () => void>()
  for (const node of nodes) {
    const id =
      node.closest<SVGElement>('[data-ref]')?.dataset.ref ??
      node.closest<SVGElement>('[data-pad]')?.dataset.pad?.split('.')[0]
    const index = node.closest<SVGElement>('[data-track]')?.dataset.track
    if (id)
      choices.set(id, () => {
        if (!selection.has(id)) select([id])
        ref.value = id
        selectedPad = node.closest<SVGElement>('[data-pad]')?.dataset.pad || ''
        mechanicalFocus = ''
        field('tracks').value = ''
        draw()
      })
    if (index)
      choices.set('Дорожка ' + (+index + 1), () => {
        field('tracks').value = index
        field('tracks').dispatchEvent(new Event('change'))
        el('copper').setAttribute('open', '')
      })
  }
  const first = choices.keys().next().value
  if (!first) return
  choices.get(first)!()
  menu.innerHTML = field('tracks').value
    ? '<button data-action="reroute">Переложить участок</button><button data-action="convert">Преобразовать</button><button data-action="remove-track">Удалить дорожку</button>'
    : partMenu
  if (choices.size > 1)
    for (const [name, choose] of choices) {
      const option = document.createElement('button')
      option.textContent = 'Выбрать · ' + name
      option.onclick = choose
      menu.append(option)
    }
  menu.hidden = false
  menu.style.left = Math.min(e.clientX, innerWidth - menu.offsetWidth - 5) + 'px'
  menu.style.top = Math.min(e.clientY, innerHeight - menu.offsetHeight - 5) + 'px'
}
document.addEventListener('pointerdown', (e) => {
  if (!menu.contains(e.target as Node)) menu.hidden = true
  for (const d of document.querySelectorAll<HTMLDetailsElement>('nav details'))
    if (!d.contains(e.target as Node)) d.open = false
})
document.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLElement>('[data-action]')
  if (button) el(button.dataset.action!).click()
  if ((e.target as Element).closest('button')) {
    menu.hidden = true
    for (const d of document.querySelectorAll<HTMLDetailsElement>('nav details')) d.open = false
  }
})
el('move').onclick = () => beginMove(false)
el('glide').onclick = () => beginMove(true)
el('edit-object').onclick = () => {
  showInspector()
  if (mechanicalFocus || selectedPad || selection.size > 1) {
    el('right').scrollTop = 0
    return
  }
  if (field('tracks').value) {
    el('copper').setAttribute('open', '')
    field('segment').focus()
  } else if (selected()) el('edit-part').click()
  else el('settings').click()
}
el('edit-track').onclick = () => {
  showInspector()
  el('pointer').click()
  el('copper').setAttribute('open', '')
  el('route-info').textContent = 'Выберите дорожку на плате. Тяните за белый сегмент или жёлтый изгиб.'
  el('edit-track').setAttribute('aria-pressed', 'true')
  scene.classList.add('track-tool')
}
el('delete-object').onclick = () => {
  if (!field('tracks').value && mechanicalFocus === 'hole') {
    const row = el('holes').children[handleIndex]
    mechanicalFocus = ''
    row?.querySelector('button')?.click()
  } else if (field('tracks').value) el('remove-track').click()
  else if (!mechanicalFocus && selection.size) deleteParts(selection)
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
    if (!dragging() && !router.active() && !mechanics.active())
      el('route-info').textContent = 'Выбор · щёлкните по объекту или выделите рамкой'
    menu.hidden = true
    for (const node of document.querySelectorAll('nav details')) node.removeAttribute('open')
    if (measuring || placing || scene.classList.contains('track-tool')) el('pointer').click()
  }
  if (
    typing(e) ||
    placing ||
    dragging() ||
    mechanics.active() ||
    router.active() ||
    !board ||
    e.defaultPrevented
  )
    return
  const cmd = action(e)
  if (cmd === 'fit') return fit()
  if (cmd === 'trace') {
    const pad =
      (pointer?.target as Element | undefined)?.closest<SVGElement>('[data-pad]')?.dataset.pad ?? selectedPad
    el('trace').click()
    if (pad) {
      const [ref, id] = pad.split('.')
      if (board.parts.find((p) => p.ref === ref)?.layout?.some((p) => p.pad === id))
        router.pin({ ref, pad: id })
    }
    return
  }
  if (!['turn', 'edit', 'move', 'glide'].includes(cmd ?? '') && e.key !== 'Delete') return
  chooseHover()
  if (e.key === 'Delete') el('delete-object').click()
  else if (cmd === 'edit') el('edit-object').click()
  else if (!field('tracks').value && cmd) el(cmd).click()
})
el('keys').onclick = () => (el('keymap') as HTMLDialogElement).showModal()
workspace(draw)
function resetTools() {
  measuring = false
  origin = undefined
  el('measure').setAttribute('aria-pressed', 'false')
  stopMove()
  scene.classList.remove('track-tool')
  el('edit-track').setAttribute('aria-pressed', 'false')
  mechanics.reset()
}
el('trace').addEventListener('click', resetTools, true)
el('pointer').onclick = () => {
  resetTools()
  if (router.active()) el('cancel').click()
  else draw()
}
el('clear-net').onclick = () => {
  net.value = ''
  draw()
}
el('locate-part').onclick = () => {
  if (selected()) focusPoint(selected())
}
el('locate-net').onclick = () => {
  const parts = board.parts.filter((p) => p.pins.some((pin) => pin.net === +net.value))
  if (parts.length) {
    const x = parts.map((p) => p.x),
      y = parts.map((p) => p.y)
    focusPoint(
      { x: (Math.min(...x) + Math.max(...x)) / 2, y: (Math.min(...y) + Math.max(...y)) / 2 },
      Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) * 1.6 + 28,
    )
  }
}
ref.ondblclick = () => el('locate-part').click()
net.ondblclick = () => el('locate-net').click()
let downloaded = false
const log = new BoardHistory()
let draftId = ''
const standalone = parent === window
function dirty() {
  return placing || log.dirty || !!el('mechanical-error').textContent || router.active() || mechanics.active()
}
function canReplace() {
  return !dirty() || confirm('В проекте есть несохранённые изменения. Заменить текущую плату?')
}
function autosave() {
  if (!standalone) return
  const draft = { id: draftId, title: board.title, time: Date.now(), text: log.text }
  const report = (message: string) => {
    if (draftId === draft.id && draft.text === log.text) el('draft-state').textContent = message
  }
  report('Запись…')
  checkpoint(draft).then(
    () => report('Черновик сохранён'),
    () => report('Черновик недоступен. Скачайте .ppcb'),
  )
}
function historyUI() {
  field('undo').disabled = !log.canUndo
  field('redo').disabled = !log.canRedo
  el('save-state').textContent =
    (embedded ? 'Устройство · ' : '.ppcb · ') +
    (log.dirty ? 'изменён' : downloaded ? 'передан на скачивание' : 'без изменений')
  el('title').textContent = (log.dirty ? '● ' : '') + board.title
}
function undo(direction: -1 | 1) {
  if (!board || dragging()) return
  if (placing) {
    el('pointer').click()
    return
  }
  if (router.active() || mechanics.active()) {
    el('pointer').click()
    return
  }
  const next = log.step(direction)
  if (!next) return
  const ids = [...selection].filter((id) => next.parts.some((p) => p.ref === id))
  const resize = next.width !== board.width || next.height !== board.height
  load(next, ref.value, net.value, true)
  if (resize) fit()
  if (ids.length) {
    select(ids, ref.value)
    draw()
  }
  autosave()
}
el('undo').onclick = () => undo(-1)
el('redo').onclick = () => undo(1)
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || !board || document.querySelector('dialog[open]')) return
  if ((e.target as Element)?.closest?.('input,textarea,[contenteditable]')) return
  if (e.code === 'KeyS') {
    e.preventDefault()
    el(e.shiftKey ? 'save-as' : 'save').click()
    return
  }
  if (e.code === 'KeyZ' || e.code === 'KeyY') {
    e.preventDefault()
    undo(e.shiftKey || e.code === 'KeyY' ? 1 : -1)
  }
})
async function showDrafts() {
  const box = el('recovery') as HTMLDialogElement
  const list = el('drafts')
  try {
    const rows = await drafts()
    list.replaceChildren()
    if (!rows.length) list.textContent = 'На этом устройстве пока нет черновиков.'
    for (const row of rows) {
      const line = document.createElement('div')
      line.className = 'pair'
      const open = document.createElement('button')
      open.textContent = row.title + ' · ' + new Date(row.time).toLocaleString()
      open.onclick = () => {
        try {
          if (!canReplace()) return
          load(JSON.parse(row.text), '', '', false, false)
          box.close()
        } catch (e) {
          el('draft-error').textContent = (e as Error).message
        }
      }
      const del = document.createElement('button')
      del.textContent = 'Удалить'
      del.onclick = async () => {
        if (!confirm('Удалить локальный черновик «' + row.title + '»?')) return
        try {
          await forget(row.id)
          if (row.id === draftId) el('draft-state').textContent = ''
          await showDrafts()
        } catch {
          el('draft-error').textContent = 'Не удалось удалить черновик'
        }
      }
      line.append(open, del)
      list.append(line)
    }
    if (!box.open) box.showModal()
  } catch {
    error(Error('Нет доступа к локальным черновикам'))
  }
}
el('restore').onclick = showDrafts
if (standalone) {
  window.addEventListener('beforeunload', (event) => {
    if (!dirty()) return
    event.preventDefault()
    event.returnValue = true
  })
  drafts().then(
    (rows) => {
      if (rows.length && el('draft-state').textContent === 'Черновики')
        el('draft-state').textContent = 'Черновики · ' + rows.length
    },
    () => {
      el('draft-state').textContent = 'Хранилище недоступно'
    },
  )
  el('draft-state').onclick = showDrafts
} else {
  for (const id of ['restore', 'draft-state', 'offline']) el(id).hidden = true
}
el('offline').onclick = async () => {
  try {
    if (!navigator.serviceWorker) throw Error('Для офлайн-работы нужен localhost или HTTPS')
    el('status').textContent = 'Сохранение редактора…'
    const registration = await installOffline()
    el('status').textContent = registration.waiting
      ? 'Обновление готово. Закройте вкладки редактора.'
      : 'Офлайн-копия готова'
  } catch (e) {
    error(e)
  }
}

// Object selection and net highlighting have independent lifetimes.
field('tracks').addEventListener(
  'change',
  () => {
    const track = field('tracks').value
    select([])
    field('tracks').value = track
  },
  true,
)
function inspectSelection() {
  const item = selected(),
    t = field('tracks').value
  if (
    (mechanicalFocus === 'hole' && !geometry(board).holes[handleIndex]) ||
    (mechanicalFocus === 'vertex' && (!('outline' in board) || !board.outline[handleIndex]))
  )
    mechanicalFocus = ''
  const label = t
    ? 'Дорожка ' + (+t + 1)
    : mechanicalFocus === 'hole'
      ? 'Монтажное отверстие'
      : mechanicalFocus
        ? 'Контур платы'
        : selection.size > 1
          ? 'Группа · ' + selection.size
          : selectedPad
            ? 'Площадка ' + selectedPad
            : item
              ? 'Компонент ' + item.ref
              : 'Плата'
  if (el('inspector').textContent !== label) {
    el('right').scrollTop = 0
    if (label === 'Плата') el('mechanics').setAttribute('open', '')
  }
  el('inspector').textContent = label
  const details = el('details')
  const group = selection.size > 1 && !t && !mechanicalFocus
  const pad = item?.pins.find((p) => item.ref + '.' + (p.pad ?? p.role) === selectedPad)
  const component = !!item && !t && !mechanicalFocus && !pad && !group
  el('arrange').hidden = !group
  el('properties').hidden = !component
  el('part-tools').hidden = !component && !group
  field('group-move').disabled = field('glide').disabled
  el('vertex-fields').hidden = true
  const holes = el('holes')
  for (const row of holes.children) row.classList.remove('current')
  if (t) {
    const track = routed(board).tracks[+t]
    const pin = board.parts.find((p) => p.ref === track.from.ref)!.pins.find((p) => p.pad === track.from.pad)!
    details.textContent =
      'Сегмент ' +
      (+field('segment').value + 1) +
      ' · Сеть ' +
      netName(board, pin.net) +
      ' · ' +
      track.from.ref +
      '.' +
      track.from.pad +
      ' → ' +
      track.to.ref +
      '.' +
      track.to.pad +
      ' · ' +
      track.layer +
      ' · ' +
      track.width +
      ' мм'
  } else if (mechanicalFocus === 'hole') {
    const h = geometry(board).holes[handleIndex]
    holes.children[handleIndex]?.classList.add('current')
    details.textContent = '№ ' + (handleIndex + 1) + ' · Ø ' + h.diameter + ' мм · X ' + h.x + ' · Y ' + h.y
    el('mechanics').setAttribute('open', '')
  } else if (mechanicalFocus === 'vertex' && 'outline' in board) {
    const p = board.outline[handleIndex]
    details.textContent = 'Вершина ' + (handleIndex + 1) + ' · тяните за узел или введите координаты'
    el('vertex-fields').hidden = false
    field('vertex-x').value = String(p.x)
    field('vertex-y').value = String(p.y)
  } else if (group) {
    details.textContent = [...selection].join(', ')
  } else if (pad && item) {
    const point = item.layout?.find((p) => p.pad === pad.pad)
    const rules = routed(board).rules
    details.textContent =
      'Сеть ' +
      netName(board, pad.net) +
      ' · ' +
      item.ref +
      ' · ' +
      item.marking +
      (point
        ? '\nX ' +
          +(item.x + point.x).toFixed(6) +
          ' мм · Y ' +
          +(item.y + point.y).toFixed(6) +
          ' мм' +
          '\nОбщие размеры платы · площадка Ø ' +
          rules.diameter +
          ' мм · сверло Ø ' +
          rules.drill +
          ' мм'
        : '\nПосадочное место не назначено')
  } else if (component) details.textContent = item!.marking
  else details.textContent = board.width + ' × ' + board.height + ' мм'
  el('right').classList.toggle('mechanical', !!mechanicalFocus || (!t && !item))
  for (const b of document.querySelectorAll<HTMLButtonElement>('nav [data-action]')) {
    const src = field(b.dataset.action!)
    b.disabled =
      src.disabled || (src.hidden && !['cycle', 'import-board', 'rules-view', 'edit-object'].includes(src.id))
  }
}
for (const axis of ['x', 'y'] as const) {
  const input = field('vertex-' + axis)
  input.onchange = () => {
    if (mechanicalFocus !== 'vertex' || !('outline' in board)) return
    try {
      const outline = board.outline.map((p, i) =>
        i === handleIndex ? { ...p, [axis]: input.valueAsNumber } : p,
      )
      board = checkBoard({ ...board, outline })
      draw()
    } catch (e) {
      inspectSelection()
      error(e)
    }
  }
}
field('segment').onchange = inspectSelection
function draw() {
  if (log.record(board)) autosave()
  historyUI()
  if (selected() && el('catalog').hasAttribute('open') && inspected !== selected()) inspect(selected())
  const scene = el('board'),
    active = Number(net.value)
  scene.replaceChildren()
  function surface(fill: string) {
    if ('outline' in board)
      return svg('polygon', { points: board.outline.map((p) => p.x + ',' + p.y).join(' '), fill })
    return svg('rect', { width: board.width, height: board.height, fill })
  }
  surface('#165c4f')
  const pattern = svg('pattern', { id: 'lattice', patternUnits: 'userSpaceOnUse' })
  svg('circle', { cx: 0, cy: 0, fill: '#c8f4e3', 'fill-opacity': 0.52 }, pattern)
  pattern.style.overflow = 'visible'
  surface('url(#lattice)').setAttribute('pointer-events', 'none')
  const points: { x: number; y: number; exit: number }[] = []
  const root = contactGroup(board),
    visited = new Set<string>()
  let contacts = 0
  const boxes: { x: number; y: number; dx: number; dy: number; ref: string }[] = []
  const warnings: string[] = []
  const paths = svg('g', {
    'pointer-events': 'none',
    visibility: field('airwires').checked ? 'visible' : 'hidden',
  })
  for (const part of board.parts) {
    const { x, y, pins, layout } = part
    const pads = new Map(layout?.map((p) => [p.pad, p]))
    const group = svg('g', {
      'data-ref': part.ref,
      'data-selected': String(selection.has(part.ref)),
      transform: 'translate(' + x + ' ' + y + ')',
    })
    const dx = layout ? Math.max(...layout.map((p) => Math.abs(p.x))) + 1.6 : 8
    const dy = layout ? Math.max(...layout.map((p) => Math.abs(p.y))) + 1.6 : 6
    for (const box of boxes)
      if (Math.abs(x - box.x) < dx + box.dx && Math.abs(y - box.y) < dy + box.dy)
        warnings.push(part.ref + ' и ' + box.ref + ' перекрываются')
    boxes.push({ x, y, dx, dy, ref: part.ref })
    if (x - dx < 0 || y - dy < 0 || x + dx > board.width || y + dy > board.height)
      warnings.push(part.ref + ' за краем платы')
    if (!layout)
      warnings.push(
        part.ref + (pins.some((p) => !p.pad) ? ' без нумерации выводов' : ' без проверки площадок'),
      )
    const art = graphics(part)
    const activePart = selection.has(part.ref)
    const outline = {
      fill: art?.color ?? '#193f40',
      stroke: activePart ? '#ffe285' : '#b0d7cf',
      'stroke-width': activePart ? 0.38 : 0.18,
      class: 'body',
    }
    const coords = (points: Point[]) => points.map((q) => q.x + ',' + q.y).join(' ')
    if (art) {
      group.setAttribute('data-art', String(art.turn))
      if (art.color === '#935d31' || art.color === '#253046')
        svg(
          'polyline',
          { points: coords(layout!), stroke: '#cedcd6', 'stroke-width': 0.45, class: 'body' },
          group,
        )
      svg('polygon', { points: coords(art.body), ...outline }, group)
      const silk = svg(
        'g',
        { class: 'silk', fill: 'none', stroke: '#fff6de', 'stroke-width': 0.2, 'pointer-events': 'none' },
        group,
      )
      svg('polygon', { points: coords(art.body), opacity: 0.65 }, silk)
      for (const mark of art.marks) svg('polyline', { points: coords(mark), 'stroke-width': 0.28 }, silk)
    } else {
      svg(
        'rect',
        { x: -dx, y: -dy, width: dx * 2, height: dy * 2, rx: 0.5, ...outline, 'stroke-dasharray': '1 .6' },
        group,
      )
      svg('title', {}, group).textContent = 'Условный контур · ' + part.ref
    }
    const extents = bounds(part)
    for (const [kind, text, at] of [
      ['refs', part.ref, Math.min(-dy + 0.4, extents.top) - 0.65],
      ['values', part.marking, Math.max(dy - 0.4, extents.bottom) + 1.9],
    ] as const) {
      const size = kind === 'refs' ? 1.9 : 1.55
      svg(
        'text',
        {
          class: kind,
          x: 0,
          y: at,
          'text-anchor': 'middle',
          fill: kind === 'refs' ? '#fff' : '#bce3d6',
          'font-size': size,
          'pointer-events': 'none',
          'paint-order': 'stroke',
          stroke: '#154d46',
          'stroke-width': 0.32,
        },
        group,
      ).textContent = text.length > 16 ? text.slice(0, 15) + '…' : text
    }
    const half = Math.ceil(pins.length / 2)
    pins.forEach((pin, i) => {
      const pos = pads.get(pin.pad ?? '') ?? {
        x: i < half ? -dx : dx,
        y: (((i % half) + 0.5) / half - 0.5) * dy * 2,
      }
      const hot = pin.net === active
      if (hot) {
        contacts++
        const key = root(part.ref + '.' + (pin.pad ?? pin.role))
        if (!visited.has(key))
          points.push({ x: x + pos.x, y: y + pos.y, exit: x + (pos.x < 0 ? -1 : 1) * (dx + 1.2) })
        visited.add(key)
      }
      const contact = svg('g', { 'data-pad': part.ref + '.' + (pin.pad ?? pin.role) }, group)
      if (pin.pad === '1' && layout)
        svg(
          'rect',
          {
            class: 'silk',
            x: pos.x - 1.08,
            y: pos.y - 1.08,
            width: 2.16,
            height: 2.16,
            fill: 'none',
            stroke: '#ffdf9e',
            'stroke-width': 0.17,
            'pointer-events': 'none',
          },
          group,
        )
      const physical = 'tracks' in board && layout ? board.rules : null
      const shape = physical
        ? svg('circle', { cx: pos.x, cy: pos.y, r: physical.diameter / 2 }, contact)
        : pin.number === 1
          ? svg('rect', { x: pos.x - 0.65, y: pos.y - 0.65, width: 1.3, height: 1.3 }, contact)
          : svg('circle', { cx: pos.x, cy: pos.y, r: hot ? 0.84 : 0.55 }, contact)
      shape.setAttribute('fill', hot ? '#ffcd43' : '#c3d6c9')
      if (physical) {
        svg('circle', { cx: pos.x, cy: pos.y, r: physical.drill / 2, fill: '#192e37' }, contact)
        if (pin.number === 1)
          svg(
            'rect',
            {
              x: pos.x - physical.diameter / 2,
              y: pos.y - physical.diameter / 2,
              width: physical.diameter,
              height: physical.diameter,
              fill: 'none',
              stroke: '#fff',
              'stroke-width': 0.1,
            },
            contact,
          )
      }
      svg('title', {}, contact).textContent = part.ref + ' · ' + pin.label + ' · ' + netName(board, pin.net)
      contact.onclick = (event) => {
        event.stopPropagation()
        if (router.active()) {
          if (pin.pad && layout) router.pin({ ref: part.ref, pad: pin.pad })
          else el('route-info').textContent = 'Выберите посадочное место для ' + part.ref
          return
        }
        // In selection mode pointerdown owns both click and drag.
      }
    })
  }
  points.sort((a, b) => a.x - b.x || a.y - b.y)
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    // Show one airwire at a time, leaving each row of pads on its outside.
    let lane = (a.y + b.y) / 2
    for (const box of boxes) {
      if (box.x + box.dx < Math.min(a.exit, b.exit) || box.x - box.dx > Math.max(a.exit, b.exit)) continue
      if (Math.abs(lane - box.y) < box.dy + 1) lane = box.y + box.dy + 1.2
    }
    svg(
      'path',
      {
        d: `M${a.x} ${a.y}H${a.exit}V${lane}H${b.exit}V${b.y}H${b.x}`,
        fill: 'none',
        stroke: '#ffcd43',
        'stroke-width': 0.45,
      },
      paths,
    )
  }
  if (router.active() || 'tracks' in board) paths.setAttribute('opacity', '0.27')
  scene.append(paths)
  const mechanical = geometry(board)
  for (const [i, h] of mechanical.holes.entries()) {
    svg('circle', {
      'data-handle': 'hole',
      'data-index': i,
      cx: h.x,
      cy: h.y,
      r: h.diameter / 2,
      fill: '#e6edef',
      stroke: '#c89c48',
      'stroke-width': 0.38,
    })
  }
  for (const [i, c] of mechanical.connectors.entries()) {
    const left = c.x - c.width / 2,
      top = c.y - c.depth / 2
    svg('rect', {
      'data-handle': 'port',
      'data-index': i,
      x: left,
      y: top,
      width: c.width,
      height: c.depth,
      fill: '#e99f33',
      'fill-opacity': 0.78,
      stroke: '#ffe4b9',
      'stroke-width': 0.35,
    })
    svg('text', {
      'pointer-events': 'none',
      x: c.x,
      y: c.y + 0.75,
      'text-anchor': 'middle',
      'font-size': 2.4,
      fill: '#142730',
    }).textContent = c.name
  }
  const left = Math.min(0, ...mechanical.connectors.map((c) => c.x - c.width / 2))
  const top = Math.min(0, ...mechanical.connectors.map((c) => c.y - c.depth / 2))
  const right = Math.max(board.width, ...mechanical.connectors.map((c) => c.x + c.width / 2))
  const bottom = Math.max(board.height, ...mechanical.connectors.map((c) => c.y + c.depth / 2))
  grid([left - 5, top - 5, right - left + 10, bottom - top + 10])
  el('part-count').textContent = String(board.parts.length)
  el('pointer').setAttribute(
    'aria-pressed',
    String(!router.active() && !placing && !measuring && !scene.classList.contains('track-tool')),
  )
  el('tool').textContent = router.active() ? 'Дорожка' : 'Выбор · ' + selection.size
  el('status').textContent =
    board.parts.length +
    ' поз. · ' +
    board.nets.length +
    ' сетей · ' +
    board.width +
    ' × ' +
    board.height +
    ' мм · Выводов в сети ' +
    contacts +
    (board.nets[active - 1]?.external ? ' · Есть связь со стендом' : '')
  const item = selected()
  router.paint()
  if (!router.active()) mechanics.paint()
  scene.classList.toggle('no-front', !field('front').checked)
  scene.classList.toggle('no-back', !field('backside').checked)
  field('move').disabled = field('glide').disabled = !item || !!field('tracks').value || router.active()
  field('delete-object').disabled =
    (!field('tracks').value && (mechanicalFocus ? mechanicalFocus !== 'hole' : !selection.size)) ||
    router.active()
  field('turn').disabled =
    !item ||
    router.active() ||
    !!field('tracks').value ||
    board.parts.some((p) => selection.has(p.ref) && (p.locked || !p.layout))
  field('edit-object').disabled = router.active()
  for (const k of ['show-grid', 'bodies', 'silk', 'refs', 'values'])
    scene.classList.toggle('no-' + k, !field(k).checked)
  for (const node of scene.querySelectorAll<SVGElement>('[data-net]'))
    node.classList.toggle('hot-net', +node.dataset.net! === active)
  el('connectivity').textContent = active
    ? contacts + ' выводов · ' + Math.max(0, points.length - 1) + ' осталось'
    : 'Подсветка отключена'
  field('new-net').disabled = field('edit-net').disabled = !board.nets.length
  field('edit-part').disabled = !item || selection.size > 1
  field('replace-part').disabled = field('delete-part').disabled =
    !item || !!item.locked || selection.size > 1
  inspectSelection()
  if (!item) return
  field('locked').checked = !!item.locked
  field('x').disabled = field('y').disabled = !!item.locked

  const description = el('package')
  description.replaceChildren()
  for (const text of [
    item.package ? 'Корпус производителя · ' + item.package : '',
    item.footprint ? 'Посадочное место · ' + item.footprint : 'Нет посадочного места',
    (item.layout ? 'Площадки сверены · ' : '') + (graphics(item) ? 'Контур F.Fab' : 'Условный контур'),
  ]) {
    if (!text) continue
    const line = document.createElement('span')
    line.title = line.textContent = text
    description.append(line)
  }
  el('report').textContent = warnings.slice(0, 8).join('. ') + (warnings.length > 8 ? '…' : '')
  for (const k of ['x', 'y'] as const) field(k).value = String(item[k])
  const body = document.querySelector('tbody')!
  body.replaceChildren()
  for (const p of item.pins) {
    const row = body.insertRow()
    if (p.net === active) row.className = 'active'
    for (const value of [p.number, p.label, p.pad]) row.insertCell().textContent = String(value ?? '—')
    const button = document.createElement('button')
    button.textContent = netName(board, p.net)
    button.onclick = () => {
      net.value = String(p.net)
      draw()
    }
    row.insertCell().append(button)
  }
}
function fillGeometry() {
  const m = geometry(board)
  field('width').value = String(board.width)
  field('height').value = String(board.height)
  field('thickness').value = String(m.thickness)
  el('holes').replaceChildren()
  el('connectors').replaceChildren()
  for (const h of m.holes) addRow('holes', h)
  for (const c of m.connectors) addRow('connectors', c)
  el('mechanical-error').textContent = ''
}
function addRow(group: 'holes' | 'connectors', values: Record<string, string | number>) {
  const row = document.createElement('div')
  row.className = 'sizes'
  const names: Record<string, string> = {
    name: 'Метка',
    x: 'X',
    y: 'Y',
    diameter: 'Ø',
    width: 'Ширина X',
    depth: 'Глубина Y',
    height: 'Высота Z',
  }
  for (const [key, value] of Object.entries(values)) {
    const label = document.createElement('label')
    label.textContent = names[key]
    const input = document.createElement('input')
    input.type = key === 'name' ? 'text' : 'number'
    input.name = key
    input.step = 'any'
    input.required = true
    input.value = String(value)
    input.onchange = applyGeometry
    label.append(input)
    row.append(label)
  }
  const remove = document.createElement('button')
  remove.textContent = group === 'holes' ? 'Удалить отверстие' : 'Удалить габарит'
  remove.onclick = () => {
    if (group === 'holes') mechanicalFocus = ''
    row.remove()
    applyGeometry()
  }
  row.append(remove)
  el(group).append(row)
}
function rows(id: string) {
  return Array.from(el(id).children, (row) =>
    Object.fromEntries(
      Array.from(row.querySelectorAll('input'), (input) => [
        input.name,
        input.type === 'number' ? input.valueAsNumber : input.value,
      ]),
    ),
  )
}
function applyGeometry() {
  try {
    const resize =
      board.width !== field('width').valueAsNumber || board.height !== field('height').valueAsNumber
    board = checkBoard({
      ...board,
      format: 'tracks' in board ? board.format : 'polden.pcb/2',
      ...dimensions(board, field('width').valueAsNumber, field('height').valueAsNumber),
      mechanics: {
        thickness: field('thickness').valueAsNumber,
        holes: rows('holes'),
        connectors: rows('connectors'),
      },
    })
    el('mechanical-error').textContent = ''
    draw()
    if (resize) fit()
  } catch (err) {
    el('mechanical-error').textContent = 'Исправьте размеры. ' + (err as Error).message
  }
  field('cad').disabled = field('save').disabled = !!el('mechanical-error').textContent
}
for (const k of ['width', 'height', 'thickness']) field(k).onchange = applyGeometry
el('add-hole').onclick = () => {
  addRow('holes', { x: 5 + el('holes').childElementCount * 10, y: 5, diameter: 3.2 })
  applyGeometry()
}
el('add-port').onclick = () => {
  addRow('connectors', {
    name: 'XP' + (el('connectors').childElementCount + 1),
    x: board.width - 2,
    y: board.height / 2,
    width: 12,
    depth: 16,
    height: 10,
  })
  applyGeometry()
}
el('cad').onclick = () => save(JSON.stringify(housingModel(board)), '.fshape')

function load(data: unknown, focus = '', active = '', editing = false, clean = true) {
  const next = checkBoard(data)
  if (!editing) {
    el('draft-state').textContent = 'Черновики'
    downloaded = false
    stopMove()
    draftId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    log.reset(next, clean)
    if (!clean) {
      board = next
      autosave()
    }
    scene.removeAttribute('viewBox')
  }
  board = next
  pointer = undefined
  field('find-part').value = field('find-net').value = ''
  el('exchange-error').textContent = ''
  resetTools()
  router.load()
  mechanics.reset()
  el('title').textContent = board.title
  ref.replaceChildren(
    ...board.parts.map(
      (c) =>
        new Option(
          c.ref +
            ' · ' +
            c.marking +
            ' · ' +
            (c.footprint ?? 'нет посадочного места') +
            (c.locked ? ' · фикс.' : ''),
          c.ref,
        ),
    ),
  )
  net.replaceChildren(
    ...board.nets.map(
      (n, i) => new Option(netName(board, i + 1) + (n.external ? ' · стенд' : ''), String(i + 1)),
    ),
  )
  for (const option of ref.options) option.title = option.text
  ref.selectedIndex = 0
  net.selectedIndex = 0
  if (board.parts.some((part) => part.ref === focus)) ref.value = focus
  select(ref.value ? [ref.value] : [])

  if (board.nets[Number(active) - 1]) net.value = active
  document.querySelector('main')!.hidden = false
  fillGeometry()
  field('cad').disabled = field('save').disabled = field('bom').disabled = false
  draw()
}
function error(e: unknown) {
  el('status').textContent = (e as Error).message
}
for (const k of ['x', 'y'] as const)
  field(k).onchange = () => {
    const v = field(k).valueAsNumber
    if (!router.active() && Number.isFinite(v) && Math.abs(v) <= 2000)
      moveParts(board.parts.map((p) => (p === selected() ? { ...p, [k]: v } : p)))
    else draw()
  }
field('locked').onchange = () => {
  if (field('locked').checked) selected().locked = true
  else delete selected().locked
  draw()
}
el('turn').onclick = rotate
ref.onchange = () => {
  select([ref.value])
  draw()
}
net.onchange = draw
el('open').onclick = () => field('file').click()
for (const id of ['file', 'footprint'])
  field(id).onchange = async () => {
    const file = field(id).files?.[0]
    if (!file) return
    field(id).value = ''
    try {
      if (file.size > 32 * 1024 * 1024) throw Error('Файл больше 32 МиБ')
      const target = board && selected()
      const text = await file.text()
      if (id === 'file') {
        const data = checkBoard(JSON.parse(text))
        if (canReplace()) load(data)
      } else if (target === selected()) {
        editFootprint(target, (copy) => assign(copy, readPads(text)))
        inspected = undefined
        draw()
      }
    } catch (e) {
      error(e)
    }
  }
// Firefox needs the top-level page to own downloads from an embedded editor.
let files: MessagePort | undefined
function save(text: string, extension: string) {
  if (files) {
    files.postMessage({ text, title: board.title, extension })
    return
  }
  const url = URL.createObjectURL(new Blob([text]))
  const a = document.createElement('a')
  a.href = url
  a.download = board.title + extension
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function readyForExchange() {
  if (placing || field('save').disabled || router.active() || mechanics.active() || dragging())
    throw Error('Проверьте размеры и завершите прокладку дорожки')
}
el('to-kicad').onclick = () => {
  try {
    readyForExchange()
    save(exportBoard(board), '.kicad_pcb')
    el('exchange-error').textContent = ''
  } catch (e) {
    el('exchange-error').textContent = (e as Error).message
  }
}
field('from-kicad').onchange = async () => {
  const input = field('from-kicad'),
    file = input.files?.[0]
  if (!file) return
  input.value = ''
  try {
    readyForExchange()
    if (file.size > 8 * 1024 * 1024) throw Error('Файл больше 8 МиБ')
    const target = board,
      before = JSON.stringify(board)
    const text = await file.text()
    if (board !== target || before !== JSON.stringify(board))
      throw Error('Плата изменилась. Выберите файл заново.')
    readyForExchange()
    const next = readRouting(board, text)
    if (!('tracks' in next)) throw Error('Нет данных о разводке')
    const message =
      'Заменить размещение и дорожки текущей платы? Получено позиций ' +
      next.parts.length +
      ', дорожек ' +
      next.tracks.length +
      '. Схема и сети сохранятся. Графика и 3D-модели KiCad не переносятся.'
    if (confirm(message)) update(next)
  } catch (e) {
    el('exchange-error').textContent = (e as Error).message
  }
}
el('save').onclick = () => {
  try {
    readyForExchange()
    save(JSON.stringify(checkBoard(board)), '.ppcb')
    downloaded = true
    log.markSaved()
    historyUI()
  } catch (e) {
    error(e)
  }
}
el('bom').onclick = () => save(bom(board), '.csv')
function form(id: string, submit: () => void) {
  const dialog = el(id + '-dialog') as HTMLDialogElement
  const message = dialog.querySelector<HTMLElement>('[role=alert]')!
  message.textContent = ''
  el(id + '-form').onsubmit = (e) => {
    e.preventDefault()
    try {
      submit()
      dialog.close()
    } catch (error) {
      message.textContent = (error as Error).message
    }
  }
  dialog.showModal()
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-close]'))
  button.onclick = () => button.closest('dialog')!.close()

function projectDialog(mode: 'new' | 'settings' | 'save-as') {
  const fresh = mode === 'new'
  const source = fresh ? blank() : board
  el('project-heading').textContent = fresh
    ? 'Новая плата'
    : mode === 'settings'
      ? 'Параметры платы'
      : 'Сохранить как…'
  el('project-apply').textContent = fresh ? 'Создать' : mode === 'settings' ? 'Применить' : 'Сохранить'
  field('project-name').value = source.title
  field('project-width').value = String(source.width)
  field('project-height').value = String(source.height)
  field('project-thickness').value = String(geometry(source).thickness)
  el('project-width').closest<HTMLElement>('.sizes')!.hidden = mode === 'save-as'
  form('project', () => {
    const title = field('project-name').value.trim()
    const width = field('project-width').valueAsNumber,
      height = field('project-height').valueAsNumber
    const thickness = field('project-thickness').valueAsNumber
    if (fresh) {
      if (canReplace()) load(blank(title, width, height, thickness), '', '', false, false)
    } else {
      const resize = thickness !== geometry(source).thickness
      const next = checkBoard({
        ...source,
        title,
        ...dimensions(source, width, height),
        ...(resize
          ? {
              format: source.format === 'polden.pcb/1' ? 'polden.pcb/2' : source.format,
              mechanics: { ...geometry(source), thickness },
            }
          : {}),
      })
      update(next)
      if (width !== source.width || height !== source.height) fit()
      if (mode === 'save-as') el('save').click()
    }
  })
  field('project-name').select()
}

function partDialog(mode: 'add' | 'edit' | 'replace') {
  const previous = mode === 'add' ? undefined : selected()
  const list = el('parts') as HTMLSelectElement
  const editing = mode === 'edit'
  el('part-heading').textContent = editing
    ? 'Свойства позиции'
    : previous
      ? 'Замена компонента'
      : 'Библиотека компонентов'
  el('part-apply').textContent = editing ? 'Применить' : previous ? 'Заменить' : 'Добавить'
  el('library').hidden = editing
  el('maker-label').hidden = !editing
  field('reference').value = previous?.ref ?? ''
  field('marking').value = previous?.marking ?? ''
  field('maker').value = previous?.manufacturer ?? ''
  field('search').value = ''
  function choose() {
    const f = footprints.find((f) => f.name === list.value)
    field('part-apply').disabled = !f
    el('part-description').textContent = f
      ? f.family + ' · ' + f.pads.length + ' конт. · ' + f.name
      : 'Нет подходящих посадочных мест'
    if (!f) return
    if (!previous) field('reference').value = nextRef(board, f)
    field('marking').value = f.name
  }
  function search() {
    const query = field('search').value.toLowerCase().trim().replace(',', '.')
    const results = footprints.filter(
      (f) =>
        (!previous || previous.pins.length === f.pads.length) &&
        (f.family + ' ' + f.name).toLowerCase().includes(query),
    )
    list.replaceChildren(...results.map((f) => new Option(f.family + ' · ' + f.name, f.name)))
    list.selectedIndex = 0
    choose()
  }
  field('part-apply').disabled = false
  if (!editing) {
    list.onchange = choose
    field('search').oninput = search
    search()
  }
  form('part', () => {
    const id = field('reference').value.trim(),
      marking = field('marking').value.trim()
    const at = previous
      ? { x: previous.x, y: previous.y }
      : {
          x:
            Math.min(board.width / 2, 15) +
            (board.parts.length % Math.max(1, Math.floor(board.width / 25))) * 25,
          y:
            Math.min(board.height / 2, 15) +
            (Math.floor(board.parts.length / Math.max(1, Math.floor(board.width / 25))) %
              Math.max(1, Math.floor(board.height / 20))) *
              20,
        }
    const next = editing
      ? properties(board, previous!.ref, id, marking, field('maker').value.trim())
      : component(
          board,
          footprints.find((f) => f.name === list.value)!,
          id,
          marking,
          at,
          previous?.ref,
        )
    update(next, id)
  })
}

function netDialog(id: number) {
  const members = el('members')
  members.replaceChildren()
  el('net-heading').textContent = id ? 'Свойства сети ' + netName(board, id) : 'Новая сеть'
  const original = board.nets[id - 1]?.names ?? []
  field('net-names').value = original.join(', ')
  for (const part of board.parts)
    for (const pin of part.pins) {
      const row = document.createElement('label')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.checked = pin.net === id
      box.value = part.ref + '.' + pin.role
      row.append(box, part.ref + ' · ' + pin.label + ' · ' + netName(board, pin.net))
      members.append(row)
    }
  form('net', () => {
    const names = field('net-names').value
    const checked = Array.from(members.querySelectorAll<HTMLInputElement>('input:checked'), (b) => b.value)
    const next = network(
      board,
      id,
      names === original.join(', ')
        ? original
        : names
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
      new Set(checked),
    )
    const [part, role] = checked[0].split(/\.(.*)/s)
    const target = next.parts.find((p) => p.ref === part)!.pins.find((p) => p.role === role)!
    update(next, ref.value, String(target.net))
  })
}
function update(next: Board, focus = ref.value, active = net.value) {
  if (router.active()) throw Error('Завершите прокладку или нажмите Esc')
  load(next, focus, active, true)
}
function deleteParts(ids: Set<string>) {
  try {
    const next = removeParts(board, ids)
    if (confirm('Удалить ' + [...ids].join(', ') + ' и дорожки этих позиций?')) update(next)
  } catch (e) {
    error(e)
  }
}
el('new').onclick = () => projectDialog('new')
el('settings').onclick = () => projectDialog('settings')
el('save-as').onclick = () => projectDialog('save-as')
el('add-part').onclick = () => partDialog('add')
el('edit-part').onclick = () => partDialog('edit')
el('replace-part').onclick = () => partDialog('replace')
el('delete-part').onclick = () => deleteParts(selection)
el('new-net').onclick = () => netDialog(0)
el('edit-net').onclick = () => netDialog(Number(net.value))

let incoming: Board | undefined
el('compare').onclick = () => field('compare-file').click()
field('compare-file').onchange = async () => {
  const input = field('compare-file')
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  try {
    readyForExchange()
    if (file.size > 32 * 1024 * 1024) throw Error('Файл больше 32 МиБ')
    const before = log.text
    const other = checkBoard(JSON.parse(await file.text()))
    if (before !== log.text) throw Error('Плата изменилась. Выберите файл заново.')
    const result = incoming ? compareBoard(other, incoming) : compareBoard(board, other)
    el('differences').textContent =
      [...result.changes, ...result.conflicts].join('\n') || 'Сети и позиции совпадают.'
    el('accept-update').textContent = result.conflicts.length
      ? 'Снять конфликтующие дорожки и применить'
      : 'Применить'
    form('compare', () => {
      if (incoming && log.dirty && !canReplace()) throw Error('Обновление отменено')
      update(result.board)
      fit()
    })
  } catch (e) {
    error(e)
  }
}
if (embedded) {
  el('compare').hidden = true
  el('new').hidden = true
  for (const node of document.querySelectorAll<HTMLElement>('[data-action=new],[data-action=open]'))
    node.hidden = true
  el('open').hidden = true
  deviceEditor(
    async (bytes) => {
      if (!bytes || bytes.length > 32 * 1024 * 1024) throw Error('Проверьте размер платы (до 32 МиБ)')
      load(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
    },
    () => {
      readyForExchange()
      return JSON.stringify(checkBoard(board))
    },
  )
} else if (parent !== window) {
  const sim = document.getElementById('platform-home')?.dataset.sim
  const sender = window.frameElement || !sim ? location.origin : new URL(sim).origin
  function receive(e: MessageEvent) {
    if (e.source !== parent || e.origin !== sender || e.data?.format !== 'polden.pcb/1') return
    try {
      load(e.data)
      incoming = checkBoard(e.data)
      el('compare').textContent = 'Обновить существующую плату…'
      files = e.ports[0]
      window.removeEventListener('message', receive)
    } catch (err) {
      error(err)
    }
  }
  window.addEventListener('message', receive)
  parent.postMessage('polden.pcb.ready', sender)
} else load(blank())
