import type { Board, Item, Track } from './board'
import { resolveTracks, type Point } from './copper'

export type Mode = '45' | '90' | 'free'
const epsilon = 1e-6
const delta = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y })
const shift = (p: Point, d: Point) => ({ x: p.x + d.x, y: p.y + d.y })
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const length = (p: Point) => Math.hypot(p.x, p.y)
const same = (a: Point, b: Point) => length(delta(a, b)) < epsilon

// Never put the pad's net/ref fields in a bend. Keep exact terminal coordinates.
export function simplify(points: Point[]) {
  const result: Point[] = []
  for (const { x, y } of points) {
    const p = { x, y }
    while (result.length >= 2) {
      const a = result.at(-2)!,
        b = result.at(-1)!
      const ab = delta(a, b),
        bp = delta(b, p)
      if (Math.abs(cross(ab, bp)) > 1e-10 * Math.min(length(ab), length(bp))) break
      result.pop()
    }
    if (!result.length || !same(result.at(-1)!, p)) result.push(p)
  }
  return result
}

// Each click fixes one leg, including its optional elbow.
export function route(a: Point, b: Point, mode: Mode, flip = false) {
  const { x, y } = delta(a, b)
  if (
    mode === 'free' ||
    Math.abs(x) < 1e-10 ||
    Math.abs(y) < 1e-10 ||
    (mode === '45' && Math.abs(Math.abs(x) - Math.abs(y)) < 1e-10)
  )
    return simplify([a, b])
  const diagonal = Math.min(Math.abs(x), Math.abs(y))
  const dx = Math.sign(x) * diagonal,
    dy = Math.sign(y) * diagonal
  const elbow =
    mode === '90'
      ? flip
        ? { x: a.x, y: b.y }
        : { x: b.x, y: a.y }
      : flip
        ? { x: a.x + dx, y: a.y + dy }
        : { x: b.x - dx, y: b.y - dy }
  return simplify([a, elbow, b])
}

export function convert(points: Point[], mode: Mode, flip = false) {
  return simplify(points.slice(1).flatMap((b, i) => route(points[i], b, mode, flip)))
}

export function withPath(track: Track, points: Point[]): Track {
  if (points.length < 2 || same(points[0], points.at(-1)!))
    throw Error('Площадки совпали. Разнесите их и переложите дорожку.')
  if (points.length > 130) throw Error('Больше 128 изгибов. Переложите участок вручную.')
  return { ...track, bends: points.slice(1, -1).map(({ x, y }) => ({ x, y })) }
}

// For automatic repairs prefer the elbow which avoids doubling back on the next segment.
function join(a: Point, b: Point, mode: Mode, next?: Point) {
  const leg = route(a, b, mode)
  if (!next || leg.length !== 3) return leg
  const direction = delta(b, next)
  const score = (p: Point) => dot(delta(p, b), direction) / length(delta(p, b))
  const other = route(a, b, mode, true)
  return other.length === 3 && score(other[1]) > score(leg[1]) ? other : leg
}

// Replace only the interval bounded by the two adjacent stationary vertices.
export function moveHandle(points: Point[], k: number, kind: string, value: Point, mode: Mode) {
  const last = points.length - 1
  const a = points[k],
    b = points[k + 1]
  if (kind === 'bend') {
    const before = join(value, points[k - 1], mode, points[k - 2]).reverse()
    const after = join(value, b, mode, points[k + 2])
    return simplify([...points.slice(0, k - 1), ...before, ...after, ...points.slice(k + 2)])
  }
  let d = value
  const axis = delta(a, b)
  if (mode !== 'free' && length(axis) >= epsilon) {
    // A segment slides along its normal, even if the pointer moves tangentially.
    const scale = cross(axis, d) / dot(axis, axis)
    d = { x: -axis.y * scale, y: axis.x * scale }
  }
  const left = Math.max(0, k - 1),
    right = Math.min(last, k + 2)
  function corner(i: number, neighbour: number) {
    const p = shift(points[i], d)
    if (mode === 'free' || i === neighbour) return p
    const side = delta(points[neighbour], points[i])
    const determinant = cross(side, axis)
    if (Math.abs(determinant) < 1e-10) return p
    const scale = cross(d, axis) / determinant
    if (scale < -1) return p
    return shift(points[i], { x: side.x * scale, y: side.y * scale })
  }
  const start = corner(k, left),
    end = corner(k + 1, right)
  const before = join(start, points[left], mode, points[left - 1]).reverse()
  const after = join(end, points[right], mode, points[right + 1])
  return simplify([
    ...points.slice(0, left),
    ...before,
    ...route(start, end, mode),
    ...after,
    ...points.slice(right + 1),
  ])
}

export function reconnect(board: Board, parts: Item[], mode: Mode): Board {
  const next = { ...board, parts }
  if (!('tracks' in board) || !('tracks' in next) || mode === 'free') return next
  const original = resolveTracks(board).tracks
  const moved = resolveTracks(next).tracks
  next.tracks = board.tracks.map((t, i) => {
    const old = original[i].points,
      path = moved[i].points
    const a = path[0],
      b = path.at(-1)!
    const first = !same(a, old[0]),
      last = !same(b, old.at(-1)!)
    if (!first && !last) return t
    if (!t.bends.length) return withPath(t, route(a, b, mode))
    const start = first ? join(a, path[1], mode, path[2]) : [a, path[1]]
    const end = last ? join(b, path.at(-2)!, mode, path.at(-3)).reverse() : [path.at(-2)!, b]
    return withPath(t, simplify([...start, ...t.bends.slice(1, -1), ...end]))
  })
  return next
}
