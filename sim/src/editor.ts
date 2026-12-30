import { networks } from './circuit'
import { memoryLines } from '../../components/part'
import { retro } from './catalog'
import { endpoints, nearestSegment, pathOf, route, orthogonal, type Wire } from './routes'
import { next, pinPositions, type Project, type Point } from './project'
export function terminals(p: Project) {
  return [
    ...p.components.flatMap((c) => pinPositions(c, p)),
    ...p.junctions.map((j) => ({ ...j, key: j.id })),
  ]
}
export function connect(p: Project, a: string, b: string, bends: Point[] = []) {
  if (a === b) return
  const w: Wire = { id: next(p, 'W'), a, b, bends: [] }
  w.bends = route(p, w, bends)
  if (bends.length) w.manual = true
  p.wires.push(w)
}
export function split(p: Project, id: string, at: Point) {
  const wire = p.wires.find((w) => w.id === id)!
  const path = pathOf(wire, endpoints(p))
  const { index, pos } = nearestSegment(path, at)
  if (pos.x === path[0].x && pos.y === path[0].y) return wire.a
  if (pos.x === path.at(-1)!.x && pos.y === path.at(-1)!.y) return wire.b
  const idJ = next(p, 'J')
  p.junctions.push({ id: idJ, ...pos })
  const tail = orthogonal([pos, ...path.slice(index + 1)])
  p.wires.push({ id: next(p, 'W'), a: idJ, b: wire.b, bends: tail.slice(1, -1), manual: true })
  wire.b = idJ
  wire.bends = orthogonal([...path.slice(0, index + 1), pos]).slice(1, -1)
  wire.manual = true
  return idJ
}
export function reroute(p: Project, ids: Set<string>, dx = 0, dy = 0) {
  const pins = endpoints(p)
  const affected = (key: string) => ids.has(key) || ids.has(key.split('.')[0])
  for (const w of p.wires) {
    const first = affected(w.a),
      last = affected(w.b)
    if (!first && !last) continue
    if (first && last && (dx || dy)) {
      for (const pt of w.bends) {
        pt.x += dx
        pt.y += dy
      }
    } else if (w.manual && w.bends.length) {
      w.bends = pathOf(w, pins).slice(1, -1)
    } else w.bends = route(p, w)
  }
  for (const label of p.labels)
    if (label.at && affected(label.at)) {
      const pt = pins.get(label.at)!
      label.x = pt.x
      label.y = pt.y
    }
}
export function remove(p: Project, ids: Set<string>) {
  const keep = (key: string) => !ids.has(key.split('.')[0])
  p.components = p.components.filter((c) => keep(c.id))
  p.junctions = p.junctions.filter((j) => keep(j.id))
  p.wires = p.wires.filter((w) => keep(w.id) && keep(w.a) && keep(w.b))
  p.labels = p.labels.filter((l) => keep(l.id) && (!l.at || keep(l.at)))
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
  if (dx || dy) reroute(p, ids, dx, dy)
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
      p.wires.push({
        ...w,
        id: next(p, 'W'),
        a,
        b,
        bends: w.bends.map((pt) => ({ x: pt.x + 60, y: pt.y + 60 })),
      })
  }
  return new Set(map.values())
}

// Only an explicit editor action adds the labels. Runtime always follows networks().
export function labelBuses(p: Project) {
  const physical = p.components.some((c) => c.model === 'ZCPU')
  const busNames = new Set(
    physical ? ['A15', 'MREQ', 'IORQ', 'M1', 'CLK', 'RESET', 'INT'] : ['A', 'D', 'CTRL'],
  )
  for (const key of ['rd', 'wr', ...memoryLines]) busNames.add(key.toUpperCase())
  for (const c of p.components.filter((c) => retro.includes(c.model))) {
    if (
      c.model === 'FLOPPY' ||
      c.model === 'FDC' ||
      c.model === 'SCAN' ||
      c.model === 'RGB' ||
      c.model === 'DEC138' ||
      c.model === 'TTL' ||
      c.part?.behavior.kind.endsWith('512x8')
    )
      continue
    for (const { key, x, y } of pinPositions(c, p)) {
      const pin = key.split('.')[1]
      const text =
        c.part && pin === 'oe' ? 'RD' : c.part && c.model === 'RAM' && pin === 'we' ? 'WR' : pin.toUpperCase()
      if (!busNames.has(text) || p.labels.some((l) => l.at === key)) continue
      p.labels.push({ id: next(p, 'NET'), at: key, text, x, y })
    }
  }
}

// Called on the editor's draft. Preserve one name for future connections and
// compare partitions before accepting an edit, since net identifiers may change.
export function wireNamedNet(p: Project, id: string) {
  const label = p.labels.find((l) => l.id === id)
  if (!label?.at) return
  const ends = p.labels.filter((l) => l.at && l.text === label.text).map((l) => l.at!)
  const before = networks(p)
  const locations = endpoints(p)
  const remaining = new Set(ends)
  let from = label.at!
  remaining.delete(from)
  p.labels = p.labels.filter((l) => !l.at || l.text !== label.text || l.id === label.id)
  while (remaining.size) {
    const a = locations.get(from)!
    let best = '',
      distance = Infinity
    for (const to of remaining) {
      const b = locations.get(to)!,
        d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
      if (d < distance) {
        best = to
        distance = d
      }
    }
    connect(p, from, best)
    remaining.delete(best)
    from = best
  }
  const after = networks(p)
  const mapped = new Map<string, string>()
  for (const [key, root] of before) {
    if (mapped.has(root) && mapped.get(root) !== after.get(key)) throw Error('Разрыв сети')
    mapped.set(root, after.get(key)!)
  }
  if (new Set(mapped.values()).size !== mapped.size) throw Error('Слияние независимых цепей')
}
