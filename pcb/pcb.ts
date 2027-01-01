import { compareBoard } from './compare'
import { installOffline } from '../shared/install'
import { BoardHistory } from './history'
import { drafts, checkpoint, forget } from './drafts'
import { dimensions, geometryEditor } from './geometry-editor'
import { grid, fit, snap, typing, viewport } from './viewport'
import type { Point } from './copper'
import { blank, component, properties, removeParts, nextRef, network } from './project'
import { deviceEditor, embedded } from '../shared/device-editor'
import { exportBoard, readRouting } from './kicad'
import { reconnect } from './angles'
import { contactGroup, inspectCopper, resolveTracks } from './copper'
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
    if ('tracks' in next && 'tracks' in board && next.tracks.length) {
      if (preview) {
        resolveTracks(next).tracks.forEach((track, i) => {
          if (!selection.has(track.from.ref) && !selection.has(track.to.ref)) return
          scene
            .querySelector('[data-track="' + i + '"]')
            ?.setAttribute('d', track.points.map((p, j) => (j ? 'L' : 'M') + p.x + ' ' + p.y).join(' '))
        })
      }
      const errors = inspectCopper(next).errors
      if (errors.length) {
        const previous = inspectCopper(board).errors
        const conflict = errors.find((msg) => !previous.includes(msg) || msg.includes('не завершена'))
        if (conflict) {
          const message = conflict + ' · Измените положение или переложите дорожку вручную.'
          if (
            preview ||
            router.mode() !== 'free' ||
            !confirm(message + ' Оставить нарушение в свободном режиме?')
          )
            throw Error(message)
        }
      }
    }
    if (preview) {
      el('route-info').classList.remove('conflict')
      el('route-info').textContent = 'Отпустите для перемещения · Esc — отмена'
    } else {
      board = checkBoard(next)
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
const dragging = viewport((start, e) => {
  if (router.active()) return
  const target = e.target as Element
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
scene.oncontextmenu = (e) => {
  e.preventDefault()
  const id = targetOf(e)
  if (!id || router.active() || mechanics.active()) return
  if (!selection.has(id)) select([id])
  ref.value = id
  draw()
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
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') menu.hidden = true
  if (typing(e) || dragging() || mechanics.active() || router.active() || !board) return
  if (e.code === 'KeyR') rotate()
  if (e.code === 'KeyF') fit()
  if (e.key === 'Delete' && selection.size) deleteParts(selection)
})
el('keys').onclick = () => (el('keymap') as HTMLDialogElement).showModal()
for (const side of ['left', 'right'])
  el('toggle-' + side).onclick = () => document.body.classList.toggle('toggle-' + side)
el('trace').addEventListener('click', () => mechanics.reset(), true)
el('pointer').onclick = () => {
  mechanics.reset()
  draw()
  if (router.active()) el('cancel').click()
}
for (const id of ['step', 'snap', 'front', 'backside', 'airwires']) field(id).onchange = draw

const log = new BoardHistory()
let draftId = ''
const standalone = parent === window
function dirty() {
  return log.dirty || !!el('mechanical-error').textContent || router.active() || mechanics.active()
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
  el('title').textContent = (log.dirty ? '● ' : '') + board.title
}
function undo(direction: -1 | 1) {
  if (!board || dragging()) return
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
  if (e.code === 'KeyS') {
    e.preventDefault()
    el(e.shiftKey ? 'save-as' : 'save').click()
    return
  }
  if ((e.target as Element)?.closest?.('input,textarea,[contenteditable]')) return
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
    svg(
      'rect',
      {
        x: -dx,
        y: -dy,
        width: dx * 2,
        height: dy * 2,
        rx: 0.6,
        fill: selection.has(part.ref) ? '#13675e' : '#19443e',
        stroke: selection.has(part.ref) ? '#ffe285' : '#a3d8c6',
        'stroke-width': 0.35,
        'stroke-dasharray': layout ? 'none' : '1 .6',
      },
      group,
    )
    svg(
      'text',
      {
        x: 0,
        y: layout && dx < 3.6 ? -dy - 0.6 : 0.75,
        'text-anchor': 'middle',
        fill: 'white',
        'font-size': 2.1,
      },
      group,
    ).textContent = part.ref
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
  el('focus').textContent =
    selection.size > 1 ? 'Выбрано ' + selection.size + ' · ' + ref.value : ref.value || 'Нет выделения'
  el('pointer').setAttribute('aria-pressed', String(!router.active()))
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
  el('properties').hidden = !item
  field('new-net').disabled = field('edit-net').disabled = !board.nets.length
  field('replace-part').disabled = field('delete-part').disabled = !!item?.locked
  if (!item) return
  field('locked').checked = !!item.locked
  field('x').disabled = field('y').disabled = !!item.locked
  field('turn').disabled = !!item.locked || !item.layout
  el('package').textContent = [
    item.marking,
    item.package ?? 'Корпус не задан',
    item.footprint,
    item.layout ? 'Площадки сверены' : '',
  ]
    .filter(Boolean)
    .join(' · ')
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
    draftId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    log.reset(next, clean)
    if (!clean) {
      board = next
      autosave()
    }
    scene.removeAttribute('viewBox')
  }
  board = next
  el('exchange-error').textContent = ''
  router.load()
  mechanics.reset()
  el('title').textContent = board.title
  ref.replaceChildren(...board.parts.map((c) => new Option(c.ref + ' · ' + c.marking, c.ref)))
  net.replaceChildren(
    ...board.nets.map(
      (n, i) => new Option(netName(board, i + 1) + (n.external ? ' · стенд' : ''), String(i + 1)),
    ),
  )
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
  if (field('save').disabled || router.active() || mechanics.active() || dragging())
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
