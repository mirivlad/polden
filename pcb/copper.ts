import type { Board, Routed, Track } from './board'
export function geometry(board: Board) {
  return board.format !== 'polden.pcb/1' ? board.mechanics : { thickness: 1.6, holes: [], connectors: [] }
}

export type Point = { x: number; y: number }
type Terminal = Track['from']
type Pad = Point & Terminal & { net: number }
export const terminal = (end: Terminal) => end.ref + '.' + end.pad
export function routed(board: Board): Routed {
  if ('tracks' in board) return board
  return {
    ...board,
    format: 'polden.pcb/3',
    mechanics: geometry(board),
    rules: { diameter: 1.6, drill: 0.8, clearance: 0.2 },
    tracks: [],
  }
}
// A terminal is addressed by physical pad, never inferred from proximity.
export function resolveTracks(board: Routed) {
  const pads = new Map<string, Pad>()
  for (const part of board.parts) {
    const nets = new Map(part.pins.map((p) => [p.pad, p.net]))
    for (const p of part.layout ?? []) {
      const pad = { ref: part.ref, pad: p.pad, net: nets.get(p.pad)!, x: part.x + p.x, y: part.y + p.y }
      pads.set(terminal(pad), pad)
    }
  }
  const tracks = board.tracks.map((t, i) => {
    const a = pads.get(terminal(t.from)),
      b = pads.get(terminal(t.to))
    if (!a || !b || a === b || a.net !== b.net)
      throw Error('Дорожка ' + (i + 1) + ' требует двух разных площадок одной сети')
    return { ...t, net: a.net, points: [a, ...t.bends, b] }
  })
  return { pads, tracks }
}
type Segment = {
  a: Point
  b: Point
  radius: number
  name: string
  net: number
  layer?: Track['layer']
  hole?: boolean
  id: string
  moving?: boolean
}
function distance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}
function side(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}
type Edge = { a: Point; b: Point }
export function gap({ a, b }: Edge, { a: c, b: d }: Edge) {
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0
  return Math.min(distance(a, c, d), distance(b, c, d), distance(c, a, b), distance(d, a, b))
}
export function edges(points: Point[]) {
  return points.map((a, i) => ({ a, b: points[(i + 1) % points.length] }))
}

export function inside(p: Point, points: Point[]) {
  let yes = false
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) yes = !yes
  }
  return yes
}
export function checkOutline(points: Point[], width: number, height: number) {
  const lines = edges(points)
  for (const [i, e] of lines.entries()) {
    const { a, b } = e
    if (a.x < 0 || a.x > width || a.y < 0 || a.y > height) throw Error('Вершина вне габаритов платы')
    if (
      Math.hypot(a.x - b.x, a.y - b.y) < 0.01 ||
      Math.abs(side(a, b, lines[(i + 1) % lines.length].b)) < 1e-8
    )
      throw Error('Проверьте длину и углы сторон')
    for (let j = i + 2; j < lines.length; j++)
      if (!(i === 0 && j === lines.length - 1) && gap(e, lines[j]) < 1e-6)
        throw Error('Самопересечение контура')
  }
}
export function contactGroup(board: Board) {
  const links = new Map<string, string>()
  const root = (key: string) => {
    while (links.has(key)) {
      const parent = links.get(key)!
      links.set(key, links.get(parent) ?? parent)
      key = parent
    }
    return key
  }
  if ('tracks' in board)
    for (const t of board.tracks) {
      const x = root(terminal(t.from)),
        y = root(terminal(t.to))
      if (x !== y) links.set(x, y)
    }
  return root
}
function obstacles(board: Routed, { pads, tracks }: ReturnType<typeof resolveTracks>, moving?: Set<string>) {
  const { diameter } = board.rules
  const segments: Segment[] = []
  for (const p of pads.values())
    segments.push({
      a: p,
      b: p,
      name: terminal(p),
      id: 'pad:' + terminal(p),
      moving: moving?.has(p.ref),
      radius: diameter / 2,
      net: p.net,
    })
  board.mechanics.holes.forEach((h, i) =>
    segments.push({
      a: h,
      b: h,
      id: 'hole:' + h.x + ',' + h.y,
      name: 'Отверстие ' + (i + 1),
      radius: h.diameter / 2,
      net: 0,
      hole: true,
    }),
  )
  tracks.forEach((t, index) => {
    const name = 'Дорожка ' + (index + 1)
    const ends = [terminal(t.from), terminal(t.to)]
    const reverse = ends[0] > ends[1]
    const key = JSON.stringify([t.layer, ...ends.sort()])
    const changed = moving && (moving.has(t.from.ref) || moving.has(t.to.ref))
    for (let i = 1; i < t.points.length; i++) {
      const a = t.points[i - 1],
        b = t.points[i]
      segments.push({
        a,
        b,
        name,
        id: key + ':' + (reverse ? t.points.length - i : i),
        moving: changed,
        net: t.net,
        layer: t.layer,
        radius: t.width / 2,
      })
    }
  })
  return segments
}

function boundary(board: Routed) {
  const contour = 'outline' in board ? edges(board.outline) : []
  return (s: Segment) => {
    if (s.hole) return 0
    const margin = s.radius + board.rules.clearance
    let dist = Infinity
    if ('outline' in board) {
      for (const e of contour) dist = Math.min(dist, gap(s, e))
      for (const p of [s.a, s.b]) {
        if (inside(p, board.outline)) continue
        let nearest = Infinity
        for (const e of contour) nearest = Math.min(nearest, distance(p, e.a, e.b))
        dist = Math.min(dist, -nearest)
      }
    } else {
      for (const p of [s.a, s.b]) dist = Math.min(dist, p.x, p.y, board.width - p.x, board.height - p.y)
    }
    return dist < margin - 1e-8 ? margin - dist : 0
  }
}

function conflict(s: Segment, t: Segment, clearance: number) {
  if ((s.layer && t.layer && s.layer !== t.layer) || (s.net === t.net && (s.layer || t.layer || s.hole)))
    return
  const free = gap(s, t) - s.radius - t.radius
  if (free < clearance - 1e-8)
    return {
      message:
        s.name + ' ↔ ' + t.name + ' · ' + (free <= 0 ? 'пересечение' : 'зазор ' + free.toFixed(3) + ' мм'),
      depth: clearance - free,
    }
}

// Cache the stationary copper for the lifetime of one gesture. Never invent a second terminal.
export function previewCopper(board: Routed, index: number, net: number) {
  const name = 'Дорожка ' + (index + 1)
  const fixed = obstacles(board, resolveTracks(board)).filter((s) => s.name !== name && s.net !== net)
  const outside = boundary(board)
  return (points: Point[], width: number, layer: Track['layer']) => {
    const radius = width / 2
    let budget = 200000
    for (let i = 1; i < points.length; i++) {
      const s = { a: points[i - 1], b: points[i], net, layer, radius, name, id: name }
      if (outside(s)) return 'Край платы'
      for (const t of fixed) {
        if (--budget < 0) return 'Нужна полная проверка'
        const r = radius + t.radius + board.rules.clearance
        if (
          Math.max(t.a.x, t.b.x) + r < Math.min(s.a.x, s.b.x) ||
          Math.max(s.a.x, s.b.x) + r < Math.min(t.a.x, t.b.x) ||
          Math.max(t.a.y, t.b.y) + r < Math.min(s.a.y, s.b.y) ||
          Math.max(s.a.y, s.b.y) + r < Math.min(t.a.y, t.b.y)
        )
          continue
        const msg = conflict(s, t, board.rules.clearance)
        if (msg) return msg.message
      }
    }
  }
}

function meeting(s: Edge, t: Edge) {
  const u = side(t.a, t.b, s.a),
    v = side(t.a, t.b, s.b)
  if (u * v < 0 && side(s.a, s.b, t.a) * side(s.a, s.b, t.b) < 0) {
    const k = u / (u - v)
    return { x: s.a.x + (s.b.x - s.a.x) * k, y: s.a.y + (s.b.y - s.a.y) * k }
  }
  const ends = [s.a, s.b, t.a, t.b]
  const distances = ends.map((p, i) => {
    const edge = i < 2 ? t : s
    return distance(p, edge.a, edge.b)
  })
  return ends[distances.indexOf(Math.min(...distances))]
}

type Violation = { key: string; depth: number; message: string }
type Scan = { issues: Violation[]; incomplete?: boolean; moving?: Set<string> }

export function inspectCopper(
  board: Routed,
  mark?: (edge: Edge, radius: number, message: string, near: Point) => void,
  scan?: Scan,
) {
  const { pads, tracks } = resolveTracks(board)
  const { clearance } = board.rules
  const errors = new Set<string>()
  const segments = obstacles(board, { pads, tracks }, scan?.moving)
  for (const p of board.parts)
    if (!p.layout) {
      errors.add(p.ref + ' без посадочного места')
      mark?.({ a: p, b: p }, 3, p.ref + ' без посадочного места', p)
    }
  for (const { a, b, name, layer, id, moving } of segments) {
    if (scan?.moving && !moving) continue
    if (layer && Math.hypot(a.x - b.x, a.y - b.y) < 0.000001) {
      scan?.issues.push({ key: 'zero:' + id, depth: 1, message: name + ' · нулевой сегмент' })
      errors.add(name + ' · нулевой сегмент')
      mark?.({ a, b }, 1, name + ' · нулевой сегмент', a)
    }
  }
  // Count only deliberately routed links. An overlap is never a substitute for an endpoint.
  const groups = new Map<number, Set<string>>()
  if (!scan) {
    const root = contactGroup(board)
    for (const p of pads.values()) {
      if (!groups.has(p.net)) groups.set(p.net, new Set())
      groups.get(p.net)!.add(root(terminal(p)))
    }
  }
  const pending = Array.from(groups, ([net, g]) => ({ net, count: g.size - 1 })).filter((n) => n.count > 0)
  const left = (s: Segment) => Math.min(s.a.x, s.b.x) - s.radius
  const local = !!scan?.moving
  if (local) segments.sort((a, b) => Number(!!b.moving) - Number(!!a.moving))
  else segments.sort((a, b) => left(a) - left(b))
  const outside = boundary(board)
  // Only test affected pairs during a gesture. A commit always scans the whole board.
  let budget = scan?.moving ? 200000 : 2000000
  const stop = () => {
    if (scan) scan.incomplete = true
    return { errors: [...errors, 'Проверка не завершена · сократите число пересечений'], pending }
  }
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]
    if (local && !s.moving) break
    const edgeDepth = outside(s)
    if (edgeDepth) {
      scan?.issues.push({ key: 'edge:' + s.id, depth: edgeDepth, message: s.name + ' · край платы' })
      errors.add(s.name + ' · край платы')
      if (mark) {
        const border =
          'outline' in board
            ? board.outline
            : [
                { x: 0, y: 0 },
                { x: board.width, y: 0 },
                { x: board.width, y: board.height },
                { x: 0, y: board.height },
              ]
        const nearest = edges(border).sort((a, b) => gap(s, a) - gap(s, b))[0]
        mark(s, s.radius, s.name + ' · край платы', meeting(s, nearest))
      }
    }
    const right = Math.max(s.a.x, s.b.x) + s.radius + clearance
    for (let j = i + 1; j < segments.length; j++) {
      const t = segments[j]
      if (!local && left(t) >= right) break
      if (--budget < 0 || errors.size >= 100 || (scan && scan.issues.length >= 1000)) return stop()
      if (local && (left(t) >= right || Math.max(t.a.x, t.b.x) + t.radius + clearance <= left(s))) continue
      const hit = conflict(s, t, clearance)
      if (hit) {
        const { message, depth } = hit
        scan?.issues.push({ key: JSON.stringify([s.id, t.id].sort()), depth, message })
        if (mark) {
          const near = meeting(s, t)
          mark(s, s.radius, message, near)
          mark(t, t.radius, message, near)
        }
        errors.add(message)
      }
    }
  }
  return { errors: [...errors], pending }
}

// Match physical objects, not translated messages or the order of the sweep.
// Multisets prevent one existing defect from masking additional intersections.
export function copperChange(before: Board, after: Board, moving?: Set<string>) {
  const scan: Scan = { issues: [], moving }
  inspectCopper(routed(after), undefined, scan)
  if (scan.incomplete)
    throw Error(moving ? 'Нужна полная проверка' : 'Проверка не завершена · подтвердить изменение невозможно')
  if (!scan.issues.length) return
  const old: Scan = { issues: [], moving }
  inspectCopper(routed(before), undefined, old)
  if (old.incomplete) throw Error('Проверка исходной платы не завершена · подтвердить изменение невозможно')
  const previous = new Map<string, number[]>()
  for (const { key, depth } of old.issues) {
    if (!previous.has(key)) previous.set(key, [])
    previous.get(key)!.push(depth)
  }
  for (const values of previous.values()) values.sort((a, b) => a - b)
  for (const issue of scan.issues.sort((a, b) => b.depth - a.depth)) {
    const limit = previous.get(issue.key)?.pop() ?? 0
    if (issue.depth > limit + 1e-8) return issue.message
  }
}
