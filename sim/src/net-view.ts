import { type Project, type Point } from './project'
import { sectionBoxes } from './symbols'
import { bounds } from './routes'

type Pin = Point & { key: string }
type Trace = { name: string; path: string; pins: string[]; branches: Point[] }

// Named connections form a display layer. Never add these paths to the electrical graph.
export function namedTraces(p: Project, pins: Map<string, Pin>) {
  const byName = new Map<string, Pin[]>()
  for (const label of p.labels) {
    if (!label.at) continue
    const pin = pins.get(label.at)
    if (!pin) continue
    if (!byName.has(label.text)) byName.set(label.text, [])
    byName.get(label.text)!.push(pin)
  }
  const nets = [...byName].filter(([, nodes]) => nodes.length > 1)
  if (!nets.length) return []
  const boxes = p.components.flatMap((c) => (c.part ? sectionBoxes(c) : [bounds(p, c)]))
  const owners = new Map(p.components.map((c) => [c.id, c]))
  const lead = (pin: Pin) => {
    const owner = owners.get(pin.key.split('.')[0])
    if (!owner) return pin
    const vertical = owner.turn % 2
    const axis = vertical ? 'y' : 'x'
    let direction = Math.sign(pin[axis] - owner[axis]) || 1
    if (owner.part && owner.part.sections.length > 1) {
      const box = boxes.find((b) =>
        vertical
          ? pin.x >= b.left &&
            pin.x <= b.right &&
            (Math.abs(pin.y - b.top) <= 10 || Math.abs(pin.y - b.bottom) <= 10)
          : pin.y >= b.top &&
            pin.y <= b.bottom &&
            (Math.abs(pin.x - b.left) <= 10 || Math.abs(pin.x - b.right) <= 10),
      )
      if (box)
        direction = vertical
          ? Math.sign(2 * pin.y - box.top - box.bottom)
          : Math.sign(2 * pin.x - box.left - box.right)
    }
    return { ...pin, [axis]: pin[axis] + direction * 60 }
  }
  const points = nets.flatMap(([, nodes]) => nodes.map(lead))
  const xs = points.map((v) => v.x),
    ys = points.map((v) => v.y)
  const xmin = Math.min(...xs) - 100,
    ymin = Math.min(...ys) - 100
  const width = Math.max(...xs) - xmin + 100,
    height = Math.max(...ys) - ymin + 100
  // Bound memory even for sparse imported boards.
  const step = Math.max(10, Math.ceil(Math.sqrt((width * height) / 350000) / 10) * 10)
  const cols = Math.ceil(width / step) + 1,
    rows = Math.ceil(height / step) + 1,
    size = rows * cols
  const x = (i: number) => xmin + (i % cols) * step,
    y = (i: number) => ymin + Math.floor(i / cols) * step
  const blocked = new Uint8Array(size)
  for (const box of boxes) {
    const left = Math.max(0, Math.ceil((box.left - xmin - 10) / step)),
      right = Math.min(cols - 1, Math.floor((box.right - xmin + 10) / step))
    if (right < left) continue
    const top = Math.max(0, Math.ceil((box.top - ymin - 10) / step)),
      bottom = Math.min(rows - 1, Math.floor((box.bottom - ymin + 10) / step))
    for (let j = top; j <= bottom; j++) blocked.fill(1, j * cols + left, j * cols + right + 1)
  }
  // Reserve separate horizontal and vertical tracks. A crossing costs less than a shared segment.
  const occupied = new Uint8Array(size)
  const buckets: number[][] = Array.from({ length: 64 }, () => [])
  const cost = new Int32Array(size),
    parent = new Int32Array(size),
    visited = new Int32Array(size),
    tree = new Int32Array(size)
  let generation = 0
  const traces: Trace[] = []
  const dirs = [-1, 1, -cols, cols]
  const index = (pt: Point) => Math.round((pt.y - ymin) / step) * cols + Math.round((pt.x - xmin) / step)
  for (const pin of nets.flatMap(([, nodes]) => nodes)) {
    const end = lead(pin),
      i = index(pin),
      last = index(end)
    const delta = Math.sign(last - i) * (pin.y === end.y ? 1 : cols)
    if (delta) for (let k = i; k !== last; k += delta) occupied[k] |= Math.abs(delta) === 1 ? 1 : 2
  }
  const priority = (name: string) => (name === 'VCC' || name === 'GND' ? 2 : /^[AD]\d+$/.test(name) ? 0 : 1)
  nets.sort(([a], [b]) => priority(a) - priority(b))
  for (const [name, nodes] of nets) {
    const id = traces.length + 1,
      branches: Point[] = []
    let path = ''
    for (const [n, pin] of nodes.entries()) {
      const end = lead(pin)
      const start = index(end)
      path +=
        'M' +
        pin.x +
        ' ' +
        pin.y +
        (pin.y === end.y ? 'H' + x(start) + 'V' + y(start) : 'V' + y(start) + 'H' + x(start))
      if (n === 0) {
        tree[start] = id
        continue
      }
      generation++
      let count = 1,
        found = -1
      buckets[0].push(start)
      visited[start] = generation
      cost[start] = 0
      parent[start] = start
      // Integer edge costs allow a small circular priority queue.
      search: for (let distance = 0; count; distance++) {
        const bucket = buckets[distance % 64]
        while (bucket.length) {
          const i = bucket.pop()!
          count--
          if (cost[i] !== distance) continue
          if (tree[i] === id) {
            found = i
            break search
          }
          for (let k = 0; k < 4; k++) {
            const delta = dirs[k],
              j = i + delta
            if (j < 0 || j >= size || (blocked[j] && tree[j] !== id)) continue
            if ((delta === 1 && j % cols === 0) || (delta === -1 && i % cols === 0)) continue
            const axis = k < 2 ? 1 : 2
            const turn = i === start ? (pin.y === end.y ? axis === 2 : axis === 1) : i - parent[i] !== delta
            const score = distance + 1 + (turn ? 9 : 0) + (occupied[j] & axis ? 35 : occupied[j] ? 2 : 0)
            if (visited[j] === generation && cost[j] <= score) continue
            cost[j] = score
            visited[j] = generation
            parent[j] = i
            buckets[score % 64].push(j)
            count++
          }
        }
      }
      for (const bucket of buckets) bucket.length = 0
      if (found < 0) {
        path += 'H' + nodes[0].x + 'V' + nodes[0].y
        continue
      }
      if (n > 1) branches.push({ x: x(found), y: y(found) })
      path += 'M' + x(found) + ' ' + y(found)
      while (found !== start) {
        const delta = parent[found] - found
        do {
          const axis = Math.abs(delta) === 1 ? 1 : 2
          occupied[found] |= axis
          found = parent[found]
          occupied[found] |= axis
          tree[found] = id
        } while (found !== start && parent[found] - found === delta)
        path += Math.abs(delta) === 1 ? 'H' + x(found) : 'V' + y(found)
      }
    }
    traces.push({ name, path, pins: nodes.map((p) => p.key), branches })
  }
  return traces
}

export function netLayer(traces: Trace[], active: (key: string) => boolean | null) {
  const groups = new Map<string, string[]>()
  const dots: string[] = []
  let focus = ''
  for (const t of traces) {
    if (active(t.pins[0])) {
      focus +=
        '<path class="net-focus" d="' +
        t.path +
        '"/>' +
        t.branches.map((pt) => '<circle cx="' + pt.x + '" cy="' + pt.y + '" r="5" fill="#d4510b"/>').join('')
      continue
    }
    const family = /^A\d+$/.test(t.name)
      ? 'address'
      : /^D\d+$/.test(t.name)
        ? 'data'
        : t.name === 'VCC'
          ? 'supply'
          : t.name === 'GND'
            ? 'ground'
            : 'signal'
    if (!groups.has(family)) groups.set(family, [])
    groups.get(family)!.push(t.path)
    for (const pt of t.branches)
      dots.push('M' + (pt.x - 3.5) + ' ' + pt.y + 'a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0')
  }
  if (!groups.size && !focus) return ''
  return (
    '<g pointer-events="none" class="net-routes">' +
    [...groups]
      .map(([family, paths]) => '<path class="net-' + family + '" d="' + paths.join('') + '"/>')
      .join('') +
    (focus ? '' : '<path fill="#285857" d="' + dots.join('') + '"/>') +
    focus +
    '</g>'
  )
}
