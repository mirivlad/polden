import { assign, bom, checkBoard, netName, type Board } from './board'
import { readPads } from '../components/kicad'
const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
const ref = el('ref') as HTMLSelectElement,
  net = el('net') as HTMLSelectElement
let board: Board
const selected = () => board.parts[ref.selectedIndex]
function svg(tag: string, attrs: Record<string, string | number>, parent: Element = el('board')) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [a, b] of Object.entries(attrs)) node.setAttribute(a, String(b))
  parent.append(node)
  return node
}
function draw() {
  const scene = el('board'),
    active = Number(net.value)
  scene.replaceChildren()
  scene.setAttribute('viewBox', [-3, -3, board.width + 6, board.height + 6].join(' '))
  svg('rect', { width: board.width, height: board.height, rx: 1, fill: '#165c4f' })
  const points: { x: number; y: number; exit: number }[] = []
  const boxes: { x: number; y: number; dx: number; dy: number; ref: string }[] = []
  const warnings: string[] = []
  const paths = svg('g', { 'pointer-events': 'none' })
  for (const part of board.parts) {
    const { x, y, pins, layout } = part
    const pads = new Map(layout?.map((p) => [p.pad, p]))
    const group = svg('g', { 'data-ref': part.ref, transform: 'translate(' + x + ' ' + y + ')' })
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
        fill: '#19443e',
        stroke: part === selected() ? '#ffe285' : '#a3d8c6',
        'stroke-width': 0.35,
        'stroke-dasharray': layout ? 'none' : '1 .6',
      },
      group,
    )
    svg(
      'text',
      { x: 0, y: 0.75, 'text-anchor': 'middle', fill: 'white', 'font-size': 2.1 },
      group,
    ).textContent = part.ref
    group.onclick = () => {
      ref.value = part.ref
      draw()
    }
    const half = Math.ceil(pins.length / 2)
    pins.forEach((pin, i) => {
      const pos = pads.get(pin.pad ?? '') ?? {
        x: i < half ? -dx : dx,
        y: (((i % half) + 0.5) / half - 0.5) * dy * 2,
      }
      const hot = pin.net === active
      if (hot) points.push({ x: x + pos.x, y: y + pos.y, exit: x + (pos.x < 0 ? -1 : 1) * (dx + 1.2) })
      const shape =
        pin.number === 1
          ? svg('rect', { x: pos.x - 0.65, y: pos.y - 0.65, width: 1.3, height: 1.3 }, group)
          : svg('circle', { cx: pos.x, cy: pos.y, r: hot ? 0.84 : 0.55 }, group)
      shape.setAttribute('fill', hot ? '#ffcd43' : '#c3d6c9')
      svg('title', {}, shape).textContent = part.ref + ' · ' + pin.label + ' · ' + netName(board, pin.net)
      shape.onclick = () => {
        net.value = String(pin.net)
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
  scene.append(paths)
  el('status').textContent =
    board.parts.length +
    ' поз. · ' +
    board.nets.length +
    ' сетей · ' +
    board.width +
    ' × ' +
    board.height +
    ' мм · Выводов в сети ' +
    points.length +
    (board.nets[active - 1]?.external ? ' · Есть связь со стендом' : '')
  const item = selected()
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
function load(data: unknown) {
  const next = checkBoard(data)
  if (!next.parts.length) throw Error('Нет позиций устройства для передачи на плату')
  board = next
  el('title').textContent = board.title
  ref.replaceChildren(...board.parts.map((c) => new Option(c.ref + ' · ' + c.marking, c.ref)))
  net.replaceChildren(
    ...board.nets.map(
      (n, i) => new Option(netName(board, i + 1) + (n.external ? ' · стенд' : ''), String(i + 1)),
    ),
  )
  document.querySelector('main')!.hidden = false
  field('save').disabled = field('bom').disabled = false
  draw()
}
function error(e: unknown) {
  el('status').textContent = (e as Error).message
}
for (const k of ['x', 'y'] as const)
  field(k).onchange = () => {
    const v = field(k).valueAsNumber
    if (Number.isFinite(v) && Math.abs(v) <= 2000) selected()[k] = v
    draw()
  }
ref.onchange = net.onchange = draw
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
      if (id === 'file') load(JSON.parse(text))
      else if (target === selected()) {
        assign(target, readPads(text))
        draw()
      }
    } catch (e) {
      error(e)
    }
  }
function save(text: string, extension: string) {
  const url = URL.createObjectURL(new Blob([text]))
  // Firefox reports downloads from the top-level browsing context.
  const owner = window.frameElement ? parent.document : document
  const a = owner.createElement('a')
  a.href = url
  a.download = board.title + extension
  owner.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
el('save').onclick = () => save(JSON.stringify(checkBoard(board)), '.ppcb')
el('bom').onclick = () => save(bom(board), '.csv')
if (parent !== window)
  window.addEventListener('message', (e) => {
    if (e.source !== parent || e.origin !== location.origin || e.data?.format !== 'polden.pcb/1') return
    try {
      load(e.data)
    } catch (err) {
      error(err)
    }
  })
