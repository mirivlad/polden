import { action } from './workspace'
import { cursor, snap, typing, focusPoint, display } from './viewport'
import { convert, moveHandle, route, simplify, withPath, type Mode } from './angles'
import { checkBoard, netName, type Board, type Track, type Routed } from './board'
import {
  copperChange,
  routed,
  resolveTracks,
  terminal,
  inspectCopper,
  previewCopper,
  type Point,
} from './copper'
const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
const pick = el('tracks') as HTMLSelectElement
const scene = document.querySelector<SVGSVGElement>('#board')!
const color = (layer: string) => (layer === 'F.Cu' ? '#ff8b57' : '#63c7ff')
const path = (points: Point[]) => points.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ')
const keys = ['diameter', 'drill', 'clearance'] as const
const info = el('route-info')
const help = info.textContent
type End = Track['from']

export function routing(current: () => Board, replace: (board: Board) => void, redraw: () => void) {
  let active = false,
    from: End | undefined,
    steps: Point[][] = [],
    edit = -1,
    checking = false
  let ghost: SVGPathElement | undefined, start: Point | undefined
  const angle = field('angle')
  const segment = el('segment') as HTMLSelectElement
  const mode = () => angle.value as Mode
  let flip = false,
    hover: Point | undefined,
    section: number | undefined
  let original: Point[] = [],
    check: ReturnType<typeof previewCopper>
  const editing = () => (edit < 0 ? undefined : routed(current()).tracks[edit])
  const width = () => editing()?.width ?? (field('trace-width').valueAsNumber || 0.4)
  const layer = () => editing()?.layer ?? (field('layer').value as Track['layer'])
  function validate(next: Board, moving?: Set<string>) {
    const conflict = copperChange(current(), next, moving)
    if (!conflict) return
    const message = active ? conflict : conflict + ' · Измените положение или переложите дорожку вручную.'
    if (moving || mode() !== 'free' || !confirm(message + ' Оставить нарушение в свободном режиме?'))
      throw Error(message)
  }
  try {
    const saved = localStorage.getItem('pcb.angle')
    if (saved && ['45', '90', 'free'].includes(saved)) angle.value = saved
  } catch {}
  function hint(message: string, conflict?: string) {
    info.classList.toggle('conflict', !!conflict)
    const text = conflict ? '⚠ ' + conflict + ' · ' + message : message
    if (info.textContent !== text) info.textContent = text
  }
  function geometry(p?: Point) {
    if (section === -1) return convert(original, mode(), flip)
    const points = [start!, ...steps.flat()]
    if (p) points.push(...route(points.at(-1)!, p, mode(), flip).slice(1))
    if (section === undefined) return simplify(points)
    const end = original[section + 1]
    return simplify([
      ...original.slice(0, section),
      ...points,
      ...route(points.at(-1)!, end, mode(), flip),
      ...original.slice(section + 2),
    ])
  }
  function preview() {
    if (!ghost || !start) return
    const points = geometry(hover)
    ghost.setAttribute('d', path(points))
    const warning = points.length > 130 ? 'Больше 128 изгибов' : check(points, width(), layer())
    ghost.setAttribute('stroke', warning ? '#ff5262' : color(layer()))
    hint(
      section === undefined
        ? 'Щелчок — участок · B — изгиб · Backspace — назад · Esc — отмена'
        : (section === -1 ? 'Вся дорожка' : 'Участок ' + (section + 1)) +
            ' · Enter — применить · Esc — отмена',
      warning,
    )
  }
  function change(index: number, points: Point[]) {
    try {
      const b = routed(current()),
        tracks = b.tracks.slice()
      tracks[index] = withPath(tracks[index], points)
      apply({ ...b, tracks })
    } catch (e) {
      hint('Переложите участок', (e as Error).message)
    }
  }
  function reset() {
    active = false
    from = undefined
    steps = []
    section = undefined
    hover = undefined
    info.classList.remove('conflict')
    edit = -1
    info.textContent = help
  }
  function apply(b: Routed) {
    try {
      const next = checkBoard(b)
      validate(next)
      reset()
      checking = true
      replace(next)
    } catch (e) {
      if (!active) redraw()
      hint(active ? 'Исправьте маршрут или нажмите Esc' : 'Изменение отменено', (e as Error).message)
    }
  }
  function line(points: Point[], width: number, layer: string) {
    const shape = document.createElementNS(scene.namespaceURI, 'path') as SVGPathElement
    shape.setAttribute('d', path(points))
    shape.setAttribute('fill', 'none')
    shape.setAttribute('stroke', color(layer))
    shape.setAttribute('stroke-width', String(width))
    shape.setAttribute('stroke-linecap', 'round')
    shape.setAttribute('stroke-linejoin', 'round')
    scene.append(shape)
    return shape
  }
  function drag(start: Point, e: PointerEvent) {
    if (active) return
    const node = e.target as SVGElement
    const b = routed(current())
    const index = Number(node.dataset.track ?? pick.value)
    const t = resolveTracks(b).tracks[index]
    const handle = node.dataset.anchor
    if (!handle) return
    const k = Number(node.dataset.index)
    const original = t.points.map(({ x, y }) => ({ x, y }))
    const inspect = previewCopper(b, index, t.net)
    let points = original
    const preview = line(original, t.width, t.layer)
    preview.setAttribute('pointer-events', 'none')
    preview.setAttribute('stroke-dasharray', '1 .6')
    if (handle === 'segment') segment.value = String(k)
    const angle = mode()
    return {
      move(p: Point, event: PointerEvent) {
        const value = handle === 'bend' ? snap(p, event) : snap({ x: p.x - start.x, y: p.y - start.y }, event)
        points = moveHandle(original, k, handle, value, angle)
        preview.setAttribute('d', path(points))
        const warning = inspect(points, t.width, t.layer)
        preview.setAttribute('stroke', warning ? '#ff5262' : '#fff5a2')
        hint('Отпустите для фиксации · Esc — отмена', warning)
      },
      end(commit: boolean) {
        preview.remove()
        if (commit) change(index, points)
        else redraw()
      },
    }
  }
  const panel = el('violations') as HTMLDetailsElement
  try {
    panel.open = localStorage.getItem('pcb.checks') === 'open'
  } catch {}
  panel.ontoggle = () => {
    try {
      localStorage.setItem('pcb.checks', panel.open ? 'open' : 'closed')
    } catch {}
  }
  function filter() {
    const severity = field('severity').value
    for (const node of el('findings').querySelectorAll('button'))
      node.hidden = !!severity && node.dataset.level !== severity
  }
  field('severity').onchange = filter
  function paint() {
    const b = routed(current())
    const { pads, tracks } = resolveTracks(b)
    padMap = pads
    const prev = pick.value
    pick.replaceChildren(
      new Option('Выберите дорожку', ''),
      ...tracks.map(
        (t, i) =>
          new Option(i + 1 + ' · ' + t.layer + ' · ' + terminal(t.from) + ' → ' + terminal(t.to), String(i)),
      ),
    )
    pick.value = prev
    const index = Number(pick.value)
    const selectedTrack = pick.value ? tracks[index] : undefined
    el('track-fields').hidden = !selectedTrack
    field('track-width').value = selectedTrack ? String(selectedTrack.width) : ''
    field('track-layer').value = selectedTrack?.layer ?? ''
    field('track-width').disabled = field('track-layer').disabled = active
    const selectedSegment = segment.value
    segment.replaceChildren(
      ...(selectedTrack?.points.slice(1) ?? []).map((_, i) => new Option(String(i + 1), String(i))),
    )
    if (+selectedSegment < segment.length) segment.selectedIndex = +selectedSegment
    segment.disabled = field('reroute').disabled = active || !selectedTrack
    field('convert').disabled = active || !selectedTrack || mode() === 'free'
    field('convert').textContent = mode() === 'free' ? 'Преобразовать' : 'В ' + mode() + '°'
    field('commit-route').hidden = section === undefined
    angle.disabled = section === -1
    field('layer').disabled = field('trace-width').disabled = edit >= 0
    field('flip').disabled = mode() === 'free'
    el('flip').textContent = flip ? '⌞' : '⌝'
    el('mode').textContent = layer() + ' · ' + (mode() === 'free' ? 'Свободный' : mode() + '°')
    info.classList.remove('conflict')
    field('track-style').disabled =
      field('retrace').disabled =
      field('remove-track').disabled =
        active || !pick.value
    field('back').disabled = steps.length === 0
    field('cancel').disabled = !active
    field('rules').disabled = pick.disabled = active
    el('trace').setAttribute('aria-pressed', String(active))
    scene.classList.toggle('routing', active)
    for (const [i, t] of tracks.entries()) {
      if (i === edit) continue
      const selected = !!pick.value && i === index
      const shape = line(t.points, t.width + (selected ? 0.22 : 0), t.layer)
      shape.style.pointerEvents = active ? 'none' : 'stroke'
      shape.setAttribute('data-track', String(i))
      shape.setAttribute('data-layer', t.layer)
      shape.style.cursor = 'pointer'
      if (selected) shape.setAttribute('stroke', '#fff5a2')
      if (selected && !active) {
        function handle(p: Point, kind: string, k: number) {
          const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
          for (const [key, value] of Object.entries({
            cx: p.x,
            cy: p.y,
            r: kind === 'bend' ? 0.9 : 0.72,
            fill: kind === 'bend' ? '#ffcd43' : '#fff',
            stroke: '#273d45',
            'stroke-width': 0.2,
            'data-layer': t.layer,
            'data-anchor': kind,
            'data-index': k,
          }))
            dot.setAttribute(key, String(value))
          scene.append(dot)
        }
        t.points.forEach((p, k) => {
          if (!k) return
          const a = t.points[k - 1]
          if (k < t.points.length - 1) handle(p, 'bend', k)
          handle({ x: (p.x + a.x) / 2, y: (p.y + a.y) / 2 }, 'segment', k - 1)
        })
      }
      shape.dataset.net = String(t.net)
      shape.onclick = (event) => {
        if (active) return
        const p = cursor(event)
        let nearest = 0,
          best = Infinity
        t.points.slice(1).forEach((b, k) => {
          const a = t.points[k],
            dx = b.x - a.x,
            dy = b.y - a.y
          const v = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
          const d = Math.hypot(p.x - a.x - dx * v, p.y - a.y - dy * v)
          if (d < best) {
            best = d
            nearest = k
          }
        })
        pick.value = String(i)
        pick.dispatchEvent(new Event('change'))
        segment.value = String(nearest)
        segment.dispatchEvent(new Event('change'))
      }
    }
    for (const pad of scene.querySelectorAll('[data-pad]')) {
      pad.setAttribute('transform', pad.parentElement!.getAttribute('transform')!)
      scene.append(pad)
    }
    ghost = undefined
    start = from ? pads.get(terminal(from)) : undefined
    if (active) {
      info.textContent = 'Выберите площадку первого вывода'
      if (start && from) {
        const source = pads.get(terminal(from))!
        original = edit >= 0 ? tracks[edit].points : []
        if (section !== undefined && section >= 0) start = original[section]
        for (const pad of scene.querySelectorAll<SVGElement>('[data-pad]')) {
          const target = pads.get(pad.dataset.pad!)
          if (
            section === undefined &&
            target &&
            target !== source &&
            target.net === source.net &&
            (edit < 0 || terminal(target) === terminal(tracks[edit].to))
          )
            pad.classList.add('target')
        }
        check = previewCopper(b, edit < 0 ? tracks.length : edit, source.net)
        ghost = line([], width(), layer())
        ghost.setAttribute('pointer-events', 'none')
        ghost.setAttribute('stroke-dasharray', '1 .6')
        preview()
      }
    } else if (pick.value) {
      const t = tracks[index]
      info.textContent =
        netName(b, t.net) +
        ' · ' +
        terminal(t.from) +
        ' → ' +
        terminal(t.to) +
        ' · ' +
        t.layer +
        ' · ' +
        t.width +
        ' мм'
    } else info.textContent = help
    if (checking) {
      let flags = 0
      const places = new Map<string, Point>()
      const { errors, pending } = inspectCopper(b, ({ a, b }, radius, message, near) => {
        if (!places.has(message)) places.set(message, near)
        if (++flags > 200) return
        const point = a.x === b.x && a.y === b.y
        const marker = document.createElementNS('http://www.w3.org/2000/svg', point ? 'circle' : 'line')
        for (const [key, value] of Object.entries({
          ...(point
            ? { cx: a.x, cy: a.y, r: radius + 0.65, fill: 'none' }
            : { x1: a.x, x2: b.x, y1: a.y, y2: b.y }),
          'data-violation': flags,
          'stroke-width': point ? 0.65 : 2 * radius + 1.35,
          stroke: '#ff4155',
          'stroke-linecap': 'round',
          opacity: 0.67,
          'pointer-events': 'none',
        }))
          marker.setAttribute(key, String(value))
        scene.append(marker)
      })
      const count = pending.reduce((sum, p) => sum + p.count, 0)
      if (!errors.length && !count && !panel.classList.contains('clean')) panel.open = false
      panel.classList.toggle('clean', !errors.length && !count)
      el('totals').textContent =
        'Дорожек ' + tracks.length + ' · нарушений ' + errors.length + ' · осталось соединений ' + count
      const findings = el('findings')
      findings.replaceChildren()
      function row(message: string, at?: Point, net?: number) {
        const node = document.createElement('button')
        node.dataset.level = net ? 'pending' : 'error'
        node.textContent =
          (net ? 'Связь · ' : 'Ошибка · ') +
          message +
          (at ? ' · X ' + display(at.x) + ' Y ' + display(at.y) + ' ' + field('units').value : '')
        node.disabled = !at || active
        node.onclick = () => {
          if (!at) return
          const track = message.match(/Дорожка (\d+)/)
          if (track) {
            pick.value = String(+track[1] - 1)
            el('copper').setAttribute('open', '')
            pick.dispatchEvent(new Event('change'))
          } else if (net) {
            field('net').value = String(net)
            redraw()
          }
          focusPoint(at, 40)
          scene.querySelector('[data-problem]')?.remove()
          const ring = document.createElementNS(scene.namespaceURI, 'circle')
          for (const [k, v] of Object.entries({
            cx: at.x,
            cy: at.y,
            r: 2.1,
            fill: 'none',
            stroke: '#ffed87',
            'stroke-width': 0.22,
            'pointer-events': 'none',
            'data-problem': 'true',
          }))
            ring.setAttribute(k, String(v))
          scene.append(ring)
        }
        findings.append(node)
      }
      for (const msg of errors) row(msg, places.get(msg))
      const first = new Map<number, Point>()
      for (const p of pads.values()) if (!first.has(p.net)) first.set(p.net, p)
      for (const p of pending) row(netName(b, p.net) + ' · осталось ' + p.count, first.get(p.net), p.net)
      filter()
    } else {
      el('totals').textContent = 'Проверить зазоры и связи'
      el('findings').replaceChildren()
      panel.classList.remove('clean')
    }
  }
  function pin(end: End) {
    if (!active || section !== undefined) return
    if (!from) {
      from = end
      redraw()
      return
    }
    const b = routed(current()),
      tracks = b.tracks.slice()
    const { pads } = resolveTracks(b)
    const dest = pads.get(terminal(end))!
    if (dest.net !== pads.get(terminal(from))!.net || terminal(end) === terminal(from))
      return hint('Выберите другой вывод', 'Нужны две разные площадки одной сети')
    if (edit >= 0 && terminal(end) !== terminal(tracks[edit].to))
      return hint('Выберите ' + terminal(tracks[edit].to), 'Нельзя менять связь при перекладке')
    if (edit < 0 && !field('trace-width').reportValidity()) return
    try {
      tracks[edit < 0 ? tracks.length : edit] = withPath(
        { from, to: end, bends: [], width: width(), layer: layer() },
        geometry(dest),
      )
      apply({ ...b, tracks })
    } catch (e) {
      hint('Исправьте маршрут', (e as Error).message)
    }
  }
  let padMap: ReturnType<typeof resolveTracks>['pads']
  scene.addEventListener('pointermove', (event) => {
    if (!ghost || section === -1 || scene.classList.contains('drag')) return
    const key = (event.target as Element).closest<SVGElement>('[data-pad]')?.dataset.pad
    hover = (key && padMap.get(key)) || snap(cursor(event), event)
    preview()
  })
  scene.addEventListener('pointerleave', () => {
    hover = undefined
    preview()
  })
  scene.addEventListener('click', (event) => {
    if (!active || !start || section === -1) return
    const p = snap(cursor(event), event)
    if (p.x < 0 || p.y < 0 || p.x > current().width || p.y > current().height) return
    const leg = route(steps.at(-1)?.at(-1) ?? start, p, mode(), flip).slice(1)
    if (!leg.length) return
    if (geometry(p).length > 130) return hint('Отмените последний участок', 'Больше 128 изгибов')
    steps.push(leg)
    hover = undefined
    field('back').disabled = false
    preview()
  })
  function cancel() {
    reset()
    redraw()
  }
  el('trace').onclick = () => {
    if (active) return cancel()
    if (!field('trace-width').reportValidity()) return
    active = true
    pick.value = ''
    redraw()
  }
  el('cancel').onclick = cancel
  el('commit-route').onclick = () => {
    if (section !== undefined) change(edit, geometry(hover))
  }
  el('back').onclick = () => {
    steps.pop()
    hover = undefined
    redraw()
  }
  el('flip').onclick = () => {
    flip = !flip
    el('flip').textContent = flip ? '⌞' : '⌝'
    preview()
  }
  angle.onchange = () => {
    angle.blur()
    try {
      localStorage.setItem('pcb.angle', mode())
    } catch {}
    redraw()
  }
  el('cycle').onclick = () => {
    if (angle.disabled) return
    angle.value = mode() === '45' ? '90' : mode() === '90' ? 'free' : '45'
    angle.dispatchEvent(new Event('change'))
  }
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return
    if (active && e.key === 'Escape') {
      e.preventDefault()
      cancel()
      return
    }
    if (typing(e)) return
    if (action(e) === 'cycle' && !scene.classList.contains('drag')) el('cycle').click()
    if (!active) return
    if (action(e) === 'flip') el('flip').click()
    if (e.key === 'Backspace') {
      e.preventDefault()
      el('back').click()
    }
    if (e.key === 'Enter' && section !== undefined) {
      e.preventDefault()
      el('commit-route').click()
    }
  })
  el('track-style').onclick = () => {
    if (!pick.value || !field('track-width').reportValidity()) return
    const b = routed(current())
    const tracks = b.tracks.slice()
    const i = Number(pick.value)
    tracks[i] = {
      ...tracks[i],
      layer: field('track-layer').value as Track['layer'],
      width: field('track-width').valueAsNumber,
    }
    apply({ ...b, tracks })
  }
  el('convert').onclick = () => begin(-1)
  el('reroute').onclick = () => begin(+segment.value)
  el('retrace').onclick = () => begin()
  function begin(part?: number) {
    section = part
    edit = Number(pick.value)
    const t = routed(current()).tracks[edit]
    from = t.from
    active = true
    redraw()
  }
  el('remove-track').onclick = () => {
    const b = routed(current())
    const i = Number(pick.value)
    pick.value = ''
    apply({ ...b, tracks: b.tracks.filter((_, k) => k !== i) })
  }
  pick.onchange = () => {
    if (pick.value) {
      field('net').value = String(resolveTracks(routed(current())).tracks[+pick.value].net)
      el('copper').setAttribute('open', '')
      segment.value = ''
    }
    redraw()
  }
  field('trace-width').oninput = () => {
    if (ghost) {
      ghost.setAttribute('stroke-width', String(width()))
      preview()
    }
  }
  el('check-copper').onclick = () => {
    checking = true
    redraw()
    panel.open = !panel.classList.contains('clean')
  }
  el('rules').onclick = () => {
    const b = routed(current())
    const rules = { ...b.rules }
    for (const key of keys) {
      if (!field(key).reportValidity()) return
      rules[key] = field(key).valueAsNumber
    }
    apply({ ...b, rules })
  }
  return {
    mode,
    validate,
    pin,
    drag,
    paint,
    active: () => active,
    load() {
      reset()
      pick.value = ''
      checking = true
      const { rules } = routed(current())
      for (const k of keys) field(k).value = String(rules[k])
    },
  }
}
