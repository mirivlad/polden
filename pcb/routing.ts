import { cursor, snap } from './viewport'
import { checkBoard, netName, type Board, type Track, type Routed } from './board'
import { routed, resolveTracks, terminal, inspectCopper, type Point } from './copper'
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
    bends: Point[] = [],
    edit = -1,
    checking = false
  let ghost: SVGPathElement | undefined, start: Point | undefined
  function reset() {
    active = false
    from = undefined
    bends = []
    edit = -1
    info.textContent = help
  }
  function apply(b: Routed) {
    try {
      const next = checkBoard(b)
      reset()
      checking = true
      replace(next)
    } catch (e) {
      info.textContent = (e as Error).message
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
    let points = original
    const preview = line(original, t.width, t.layer)
    preview.setAttribute('stroke', '#fff5a2')
    preview.setAttribute('stroke-dasharray', '1 .6')
    return {
      move(p: Point, event: PointerEvent) {
        points = original.slice()
        if (handle === 'bend') points[k] = snap(p, event)
        else {
          const delta = snap({ x: p.x - start.x, y: p.y - start.y }, event)
          const shift = (q: Point) => ({ x: +(q.x + delta.x).toFixed(5), y: +(q.y + delta.y).toFixed(5) })
          points[k] = shift(original[k])
          points[k + 1] = shift(original[k + 1])
          // Terminal centres never move. Insert a dogleg at a terminal segment.
          if (k === 0) points.unshift(original[0])
          if (k + 2 === original.length) points.push(original.at(-1)!)
        }
        preview.setAttribute('d', path(points))
      },
      end(commit: boolean) {
        preview.remove()
        if (!commit) return
        const tracks = b.tracks.slice()
        tracks[index] = { ...tracks[index], bends: points.slice(1, -1) }
        apply({ ...b, tracks })
      },
    }
  }
  function paint() {
    const b = routed(current())
    const { pads, tracks } = resolveTracks(b)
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
    field('track-style').disabled =
      field('retrace').disabled =
      field('remove-track').disabled =
        active || !pick.value
    field('back').disabled = bends.length === 0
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
      shape.onclick = () => {
        pick.value = String(i)
        el('copper').setAttribute('open', '')
        redraw()
      }
    }
    for (const pad of scene.querySelectorAll('[data-pad]')) {
      pad.setAttribute('transform', pad.parentElement!.getAttribute('transform')!)
      scene.append(pad)
    }
    ghost = undefined
    start = from ? pads.get(terminal(from)) : undefined
    if (active) {
      info.textContent = from
        ? 'Начало ' + terminal(from) + ' · Щёлкните для изгиба или выберите вторую площадку. Esc — отмена.'
        : 'Выберите площадку первого вывода. Нужны проверенные посадочные места.'
      if (start) {
        ghost = line([start, ...bends], field('trace-width').valueAsNumber || 0.4, field('layer').value)
        ghost.setAttribute('pointer-events', 'none')
        ghost.setAttribute('stroke-dasharray', '1 .6')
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
      const { errors, pending } = inspectCopper(b, ({ a, b }, radius) => {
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
      el('violations').classList.toggle('clean', !errors.length && !count)
      el('violations').textContent = [
        'Дорожек ' + tracks.length + ' · нарушений ' + errors.length + ' · осталось соединений ' + count,
        ...errors,
        ...pending.slice(0, 20).map((p) => netName(b, p.net) + ' · осталось ' + p.count),
      ].join('\n')
    } else el('violations').textContent = ''
  }
  function pin(end: End) {
    if (!active) return false
    if (!from) {
      from = end
      redraw()
      return true
    }
    const b = routed(current())
    const t: Track = {
      from,
      to: end,
      bends,
      width: field('trace-width').valueAsNumber,
      layer: field('layer').value as Track['layer'],
    }
    const tracks = b.tracks.slice()
    tracks[edit < 0 ? tracks.length : edit] = t
    apply({ ...b, tracks })
    return true
  }
  scene.addEventListener('pointermove', (event) => {
    if (start && ghost) ghost.setAttribute('d', path([start, ...bends, snap(cursor(event), event)]))
  })
  scene.addEventListener('click', (event) => {
    if (!active || !from) return
    const p = snap(cursor(event), event)
    if (p.x < 0 || p.y < 0 || p.x > current().width || p.y > current().height || bends.length >= 128) return
    bends.push(p)
    redraw()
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
  document.addEventListener('keydown', (e) => {
    if (active && e.key === 'Escape') {
      e.preventDefault()
      cancel()
    }
  })
  el('back').onclick = () => {
    bends.pop()
    redraw()
  }
  el('track-style').onclick = () => {
    if (!field('trace-width').reportValidity()) return
    const b = routed(current())
    const tracks = b.tracks.slice()
    const i = Number(pick.value)
    tracks[i] = {
      ...tracks[i],
      layer: field('layer').value as Track['layer'],
      width: field('trace-width').valueAsNumber,
    }
    apply({ ...b, tracks })
  }
  el('retrace').onclick = () => {
    edit = Number(pick.value)
    const t = routed(current()).tracks[edit]
    from = t.from
    active = true
    field('trace-width').value = String(t.width)
    field('layer').value = t.layer
    redraw()
  }
  el('remove-track').onclick = () => {
    const b = routed(current())
    const i = Number(pick.value)
    pick.value = ''
    apply({ ...b, tracks: b.tracks.filter((_, k) => k !== i) })
  }
  pick.onchange = redraw
  for (const k of ['layer', 'trace-width']) field(k).onchange = redraw
  el('check-copper').onclick = () => {
    checking = true
    redraw()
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
    pin,
    drag,
    paint,
    active: () => active,
    load() {
      reset()
      pick.value = ''
      checking = 'tracks' in current()
      const { rules } = routed(current())
      for (const k of keys) field(k).value = String(rules[k])
    },
  }
}
