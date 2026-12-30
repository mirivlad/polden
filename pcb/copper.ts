import type { Board, Routed, Track } from './board'
export function geometry(board: Board) {
  return board.format !== 'polden.pcb/1' ? board.mechanics : { thickness: 1.6, holes: [], connectors: [] }
}

export type Point = { x: number; y: number }
type Terminal = Track['from']
type Pad = Point & Terminal & { net: number }
export const terminal = (end: Terminal) => end.ref + '.' + end.pad
export function routed(board: Board): Routed {
  if (board.format === 'polden.pcb/3') return board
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
function gap({ a, b }: Segment, { a: c, b: d }: Segment) {
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0
  return Math.min(distance(a, c, d), distance(b, c, d), distance(c, a, b), distance(d, a, b))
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
  if (board.format === 'polden.pcb/3')
    for (const t of board.tracks) {
      const x = root(terminal(t.from)),
        y = root(terminal(t.to))
      if (x !== y) links.set(x, y)
    }
  return root
}
export function inspectCopper(board: Routed) {
  const { pads, tracks } = resolveTracks(board)
  const { diameter, clearance } = board.rules
  const errors = new Set<string>()
  const segments: Segment[] = []
  const root = contactGroup(board)
  for (const p of board.parts) if (!p.layout) errors.add(p.ref + ' без посадочного места')
  for (const p of pads.values())
    segments.push({ a: p, b: p, name: terminal(p), radius: diameter / 2, net: p.net })
  board.mechanics.holes.forEach((h, i) =>
    segments.push({ a: h, b: h, name: 'Отверстие ' + (i + 1), radius: h.diameter / 2, net: 0, hole: true }),
  )
  tracks.forEach((t, index) => {
    const name = 'Дорожка ' + (index + 1)
    for (let i = 1; i < t.points.length; i++) {
      const a = t.points[i - 1],
        b = t.points[i]
      if (Math.hypot(a.x - b.x, a.y - b.y) < 0.000001) errors.add(name + ' · нулевой сегмент')
      segments.push({ a, b, name, net: t.net, layer: t.layer, radius: t.width / 2 })
    }
  })
  // Count only deliberately routed links. An overlap is never a substitute for an endpoint.
  const groups = new Map<number, Set<string>>()
  for (const p of pads.values()) {
    if (!groups.has(p.net)) groups.set(p.net, new Set())
    groups.get(p.net)!.add(root(terminal(p)))
  }
  const pending = Array.from(groups, ([net, g]) => ({ net, count: g.size - 1 })).filter((n) => n.count > 0)
  const left = (s: Segment) => Math.min(s.a.x, s.b.x) - s.radius
  segments.sort((a, b) => left(a) - left(b))
  let budget = 2000000
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]
    for (const p of [s.a, s.b])
      if (!s.hole && Math.min(p.x, p.y, board.width - p.x, board.height - p.y) < s.radius + clearance - 1e-8)
        errors.add(s.name + ' · край платы')
    const right = Math.max(s.a.x, s.b.x) + s.radius + clearance
    for (let j = i + 1; j < segments.length && left(segments[j]) < right; j++) {
      if (--budget < 0 || errors.size >= 100)
        return { errors: [...errors, 'Проверка не завершена · сократите число пересечений'], pending }
      const t = segments[j]
      if ((s.layer && t.layer && s.layer !== t.layer) || (s.net === t.net && (s.layer || t.layer || s.hole)))
        continue
      const free = gap(s, t) - s.radius - t.radius
      if (free < clearance - 1e-8)
        errors.add(
          s.name + ' ↔ ' + t.name + ' · ' + (free <= 0 ? 'пересечение' : 'зазор ' + free.toFixed(3) + ' мм'),
        )
    }
  }
  return { errors: [...errors], pending }
}
