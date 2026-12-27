import { next, pinPositions, type Project, type Point } from './project'
export function terminals(p: Project) {
  return [
    ...p.components.flatMap((c) => pinPositions(c, p)),
    ...p.junctions.map((j) => ({ ...j, key: j.id })),
  ]
}
export function connect(p: Project, a: string, b: string, bends: Point[] = []) {
  if (a !== b) p.wires.push({ id: next(p, 'W'), a, b, bends })
}
export function split(p: Project, id: string, at: Point) {
  const wire = p.wires.find((w) => w.id === id)!
  const pins = terminals(p)
  const path = [
    pins.find((pin) => pin.key === wire.a)!,
    ...wire.bends,
    pins.find((pin) => pin.key === wire.b)!,
  ]
  let best = Infinity,
    index = 0,
    pos = at
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      dx = b.x - a.x,
      dy = b.y - a.y
    const u = Math.min(1, Math.max(0, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    const x = a.x + u * dx,
      y = a.y + u * dy,
      d = Math.hypot(x - at.x, y - at.y)
    if (d < best) {
      best = d
      index = i - 1
      pos = { x, y }
    }
  }
  const idJ = next(p, 'J')
  p.junctions.push({ id: idJ, ...pos })
  connect(p, idJ, wire.b, wire.bends.slice(index))
  wire.b = idJ
  wire.bends = wire.bends.slice(0, index)
  return idJ
}
export function remove(p: Project, ids: Set<string>) {
  const keep = (key: string) => !ids.has(key.split('.')[0])
  p.components = p.components.filter((c) => keep(c.id))
  p.junctions = p.junctions.filter((j) => keep(j.id))
  p.wires = p.wires.filter((w) => keep(w.id) && keep(w.a) && keep(w.b))
  p.probes = p.probes.filter((q) => keep(q.at) && (!q.reference || keep(q.reference)))
  if (p.recording?.actions.some((a) => ids.has(a.id))) delete p.recording
  if (p.variants) {
    for (const v of p.variants) for (const id of ids) delete v.values[id]
    p.variants = p.variants.filter((v) => Object.keys(v.values).length)
    if (!p.variants.length) delete p.variants
  }
  for (const e of p.experiments) if (e.source && !keep(e.source)) e.source = null
}
export function translate(p: Project, ids: Set<string>, dx: number, dy: number) {
  for (const obj of [...p.components, ...p.junctions])
    if (ids.has(obj.id)) {
      obj.x += dx
      obj.y += dy
    }
  for (const w of p.wires)
    if (ids.has(w.a.split('.')[0]) && ids.has(w.b.split('.')[0]))
      for (const pt of w.bends) {
        pt.x += dx
        pt.y += dy
      }
}
export function duplicate(p: Project, ids: Set<string>) {
  const map = new Map<string, string>()
  for (const c of [...p.components])
    if (ids.has(c.id)) {
      const id = next(p, c.model)
      p.components.push({ ...structuredClone(c), id, x: c.x + 60, y: c.y + 60 })
      map.set(c.id, id)
    }
  for (const j of [...p.junctions])
    if (ids.has(j.id)) {
      const id = next(p, 'J')
      p.junctions.push({ id, x: j.x + 60, y: j.y + 60 })
      map.set(j.id, id)
    }
  const remap = (key: string) => {
    const [id, pin] = key.split('.')
    return map.has(id) ? map.get(id)! + (pin ? '.' + pin : '') : null
  }
  for (const w of [...p.wires]) {
    const a = remap(w.a),
      b = remap(w.b)
    if (a && b)
      connect(
        p,
        a,
        b,
        w.bends.map((pt) => ({ x: pt.x + 60, y: pt.y + 60 })),
      )
  }
  return new Set(map.values())
}
