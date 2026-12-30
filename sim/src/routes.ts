import { sectionBoxes } from './symbols'
import { retro, retroSize } from './catalog'
import { pinPositions, pinsOf, type Project, type Component, type Point } from './project'

export type Wire = Project['wires'][number]
export const grid = (v: number) => Math.round(v / 20) * 20
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const horizontal = (a: Point, b: Point) => a.y === b.y
const xy = ({ x, y }: Point) => ({ x, y })
export function endpoints(p: Project) {
  return new Map([
    ...p.components.flatMap((c) => pinPositions(c, p).map((pt) => [pt.key, xy(pt)] as const)),
    ...p.junctions.map((j) => [j.id, xy(j)] as const),
  ])
}

// Keep explicit anchors. Old diagonal spans acquire a corner for display without rewriting the file.
export function orthogonal(points: Point[]) {
  const path = [xy(points[0])]
  for (const b of points.slice(1)) {
    const a = path.at(-1)!
    if (a.x !== b.x && a.y !== b.y) path.push({ x: b.x, y: a.y })
    if (!same(a, b)) path.push(xy(b))
  }
  if (path.length === 1) path.push(xy(points.at(-1)!))
  return path
}
export function pathOf(w: Wire, pins: Map<string, Point>) {
  return orthogonal([pins.get(w.a)!, ...w.bends, pins.get(w.b)!])
}
function simplify(path: Point[]) {
  const out: Point[] = []
  for (const pt of path) {
    if (out.length && same(out.at(-1)!, pt)) continue
    if (out.length > 1) {
      const a = out.at(-2)!,
        b = out.at(-1)!
      if ((a.x === b.x && b.x === pt.x) || (a.y === b.y && b.y === pt.y)) out.pop()
    }
    out.push(xy(pt))
  }
  return out
}
export function bounds(p: Project, c: Component) {
  let [w, h] =
    c.model === 'LCD'
      ? [148, 99]
      : ['PICO', 'PICO2'].includes(c.model)
        ? [88, 162]
        : c.model === 'AVR'
          ? [88, 142]
          : c.model === 'HEAT'
            ? [108, 57]
            : c.model === 'X'
              ? [48, 20 * Math.ceil(pinsOf(p, c).length / 2)]
              : ['G', 'PWR'].includes(c.model)
                ? [17, 15]
                : [26, 23]
  if (retro.includes(c.model)) {
    const [width, height] = retroSize(c.model)
    w = width - 12
    h = height + 2
  }
  if (c.turn % 2) [w, h] = [h, w]
  const offset = c.model === 'G' ? 15 : c.model === 'PWR' ? -15 : 0
  const x = c.x + [0, -1, 0, 1][c.turn] * offset,
    y = c.y + [1, 0, -1, 0][c.turn] * offset
  return { left: x - w, right: x + w, top: y - h, bottom: y + h }
}
function span(a: Point, b: Point) {
  return {
    left: Math.min(a.x, b.x),
    right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y),
    bottom: Math.max(a.y, b.y),
  }
}
type Box = ReturnType<typeof span>
function edges(path: Point[]) {
  return path.slice(1).map((b, i) => span(path[i], b))
}
function overlap(a: Box, b: Box) {
  return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom
}
// Compare short doglegs and lanes just outside nearby obstacles. Never infer a net from geometry.
export function route(p: Project, wire: Wire, anchors: Point[] = []) {
  const pins = endpoints(p)
  const first = pins.get(wire.a)!,
    last = pins.get(wire.b)!
  // Prefer continuing along a pin's lead before making the first turn.
  function pinAxis(key: string) {
    const c = p.components.find((c) => c.id === key.split('.')[0])
    if (!c || ['G', 'PWR'].includes(c.model)) return
    return c.turn % 2 === 0
  }
  const startAxis = pinAxis(wire.a),
    endAxis = pinAxis(wire.b)
  const boxes = p.components.flatMap((c) => (c.part ? sectionBoxes(c) : [bounds(p, c)]))
  for (const [key, pt] of pins) {
    if (key !== wire.a && key !== wire.b)
      boxes.push({ left: pt.x - 6, right: pt.x + 6, top: pt.y - 6, bottom: pt.y + 6 })
  }
  const tracks = p.wires.filter((w) => w.id !== wire.id).flatMap((w) => edges(pathOf(w, pins)))
  function leg(a: Point, b: Point) {
    const range = span(a, b)
    const area = {
      left: range.left - 100,
      right: range.right + 100,
      top: range.top - 100,
      bottom: range.bottom + 100,
    }
    const nearby = boxes.filter((o) => overlap(area, o))
    const others = tracks.filter((o) => overlap(area, o))
    let cost = Infinity,
      best: Point[] = []
    function tryPath(...via: Point[]) {
      const points = simplify([a, ...via, b])
      let score = 24 * points.length
      if (points.length > 1) {
        if (a === first && startAxis !== undefined && horizontal(points[0], points[1]) !== startAxis)
          score += 16
        if (b === last && endAxis !== undefined && horizontal(points.at(-2)!, points.at(-1)!) !== endAxis)
          score += 16
      }
      for (const s of edges(points)) {
        score += s.right - s.left + s.bottom - s.top
        for (const box of nearby) if (overlap(s, box)) score += 100000
        for (const t of others) {
          if (!overlap(s, t)) continue
          const shared =
            Math.min(s.right, t.right) -
            Math.max(s.left, t.left) +
            Math.min(s.bottom, t.bottom) -
            Math.max(s.top, t.top)
          if (shared > 0) score += 500 + shared
          else if (![a, b].some((pt) => overlap(span(pt, pt), s) && overlap(span(pt, pt), t))) score += 85
        }
      }
      if (score < cost) {
        best = points
        cost = score
      }
    }
    tryPath({ x: b.x, y: a.y })
    if (cost <= 48 + range.right - range.left + range.bottom - range.top) return best
    tryPath({ x: a.x, y: b.y })
    const lanes = (a: number, b: number) =>
      new Set([
        grid((a + b) / 2),
        grid(a) - 20,
        grid(b) + 20,
        grid(a) + 20,
        grid(b) - 20,
        grid(a) - 40,
        grid(b) + 40,
      ])
    const xs = lanes(a.x, b.x),
      ys = lanes(a.y, b.y)
    for (const box of nearby.slice(0, 20)) {
      xs.add(grid(box.left) - 20).add(grid(box.right) + 20)
      ys.add(grid(box.top) - 20).add(grid(box.bottom) + 20)
    }
    for (const x of xs) tryPath({ x, y: a.y }, { x, y: b.y })
    for (const y of ys) tryPath({ x: a.x, y }, { x: b.x, y })
    // A pin facing away from the destination may require detours at both ends.
    if (cost >= 100000) {
      for (const x of [grid(a.x) - 20, grid(a.x) + 20]) {
        for (const y of ys) {
          tryPath({ x, y: a.y }, { x, y }, { x: b.x, y })
          for (const tail of [grid(b.x) - 20, grid(b.x) + 20])
            tryPath({ x, y: a.y }, { x, y }, { x: tail, y }, { x: tail, y: b.y })
        }
      }
      for (const y of [grid(a.y) - 20, grid(a.y) + 20])
        for (const x of xs) tryPath({ x: a.x, y }, { x, y }, { x, y: b.y })
    }
    return best
  }
  const path = [first]
  for (const target of [...anchors, last]) path.push(...leg(path.at(-1)!, target).slice(1))
  return path.slice(1, -1)
}

export function moveSegment(path: Point[], i: number, at: Point) {
  const a = path[i],
    b = path[i + 1]
  const shift = (pt: Point) => (horizontal(a, b) ? { x: pt.x, y: at.y } : { x: at.x, y: pt.y })
  const before = path.slice(0, i || 1),
    after = path.slice(Math.min(i + 2, path.length - 1))
  return orthogonal([...before, shift(a), shift(b), ...after]).slice(1, -1)
}
export function moveCorner(path: Point[], i: number, at: Point) {
  const copy = path.map(xy)
  for (const j of [i - 1, i + 1]) {
    if (j === 0 || j === path.length - 1) continue
    if (horizontal(path[i], path[j])) copy[j].y = at.y
    else copy[j].x = at.x
  }
  copy[i] = at
  return orthogonal(copy).slice(1, -1)
}
export function nearestSegment(path: Point[], at: Point) {
  let distance = Infinity,
    index = 0,
    pos = at
  for (const [i, s] of edges(path).entries()) {
    const x = Math.max(s.left, Math.min(s.right, at.x)),
      y = Math.max(s.top, Math.min(s.bottom, at.y))
    const d = Math.hypot(x - at.x, y - at.y)
    if (d < distance) {
      distance = d
      index = i
      pos = { x, y }
    }
  }
  return { index, pos }
}

export function deleteCorner(path: Point[], i: number) {
  const before = path[i - 1],
    after = path[i + 1],
    old = path[i]
  const via = horizontal(before, old) ? { x: before.x, y: after.y } : { x: after.x, y: before.y }
  return simplify([...path.slice(0, i), via, ...path.slice(i + 1)]).slice(1, -1)
}
