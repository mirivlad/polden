import type { Item } from './board'
import type { Point } from './copper'
import { footprints } from '../components/footprints'

// Mechanical dimensions in mm from KiCad 9.0.2 F.Fab. Local origin is
// the centre of the pin bounding box, just like assign() in board.ts.
const p = (x: number, y: number) => ({ x, y })
const box = (x: number, y: number) => [p(-x, -y), p(x, -y), p(x, y), p(-x, y)]
function arc(r: number, angle = Math.PI, cy = 0) {
  return Array.from({ length: 33 }, (_, i) => {
    const a = angle * (i / 16 - 1)
    return p(r * Math.cos(a), cy + r * Math.sin(a))
  })
}
type Profile = { body: Point[]; marks: Point[][]; color: string }
function profile(name: string): Profile | undefined {
  if (/^R_Axial_DIN0207_L6\.3mm_D2\.5mm_P(7\.62|10\.16|15\.24)mm_Horizontal$/.test(name))
    return { body: box(3.15, 1.25), marks: [], color: '#935d31' }
  if (/^D_DO-41_SOD81_P(7\.62|10\.16|12\.70)mm_Horizontal$/.test(name))
    return { body: box(2.6, 1.35), marks: [[p(-1.82, -1.35), p(-1.82, 1.35)]], color: '#253046' }
  if (name === 'CP_Radial_D5.0mm_P2.50mm')
    return {
      body: arc(2.5).slice(0, -1),
      marks: [
        [p(-2.2, -1.1), p(-1.45, -1.1)],
        [p(-1.82, -1.48), p(-1.82, -0.72)],
      ],
      color: '#195679',
    }
  if (name === 'LED_D5.0mm')
    return {
      body: arc(2.9, Math.acos(-2.5 / 2.9)),
      marks: [arc(2.5), [p(-2.5, -1.47), p(-2.5, 1.47)]],
      color: '#9e3b46',
    }
  if (name === 'DIP-8_W7.62mm')
    return {
      body: [p(-3.175, -4.08), p(-2.175, -5.08), p(3.175, -5.08), p(3.175, 5.08), p(-3.175, 5.08)],
      marks: [[p(-0.9, -5.08), p(0, -4.18), p(0.9, -5.08)]],
      color: '#263242',
    }
  if (name === 'PinHeader_1x02_P2.54mm_Vertical')
    return {
      body: [p(-1.27, -1.905), p(-0.635, -2.54), p(1.27, -2.54), p(1.27, 2.54), p(-1.27, 2.54)],
      marks: [[p(-1.27, 0), p(1.27, 0)]],
      color: '#342f46',
    }
  if (name === 'TO-92') {
    const a = arc(2.48, Math.PI * 0.75, 0.635)
    return { body: a.map((q) => p(q.y - 0.635, 0.635 - q.x)), marks: [], color: '#222d35' }
  }
  if (name === 'TO-220-3_Vertical')
    return {
      body: [p(-5, -3.15), p(5, -3.15), p(5, 1.25), p(-5, 1.25)],
      marks: [
        [p(-5, -1.88), p(5, -1.88)],
        [p(-1.85, -3.15), p(-1.85, -1.88)],
        [p(1.85, -3.15), p(1.85, -1.88)],
      ],
      color: '#304154',
    }
}
const catalogue = new Map(footprints.map((f) => [f.name, f]))
export function graphics(item: Item) {
  const name = item.footprint?.split(':').at(-1)
  if (!name || !item.layout) return
  const shape = profile(name),
    source = catalogue.get(name)
  if (!source || !shape || source.pads.length !== item.layout.length) return
  const pads = new Map(item.layout.map((q) => [q.pad, q]))
  const origin = pads.get('1')
  if (!origin) return
  for (let turn = 0; turn < 4; turn++) {
    function rotate(q: Point) {
      let { x, y } = q
      for (let i = 0; i < turn; i++) [x, y] = [-y, x]
      return { x, y }
    }
    const matches = source.pads.every((q) => {
      const actual = pads.get(q.pad),
        v = rotate(q)
      return actual && Math.hypot(actual.x - origin.x - v.x, actual.y - origin.y - v.y) < 1e-5
    })
    if (matches) {
      const offset = rotate(
        p(
          (Math.max(...source.pads.map((q) => q.x)) + Math.min(...source.pads.map((q) => q.x))) / 2,
          (Math.max(...source.pads.map((q) => q.y)) + Math.min(...source.pads.map((q) => q.y))) / 2,
        ),
      )
      const transform = (q: Point) => {
        const v = rotate(q)
        return p(v.x + origin.x + offset.x, v.y + origin.y + offset.y)
      }
      return {
        body: shape.body.map(transform),
        marks: shape.marks.map((m) => m.map(transform)),
        color: shape.color,
        turn,
      }
    }
  }
}

export function bounds(item: Item) {
  const body = graphics(item)?.body
  const points = body ?? item.layout ?? box(6.4, 4.4)
  const x = points.map((p) => p.x),
    y = points.map((p) => p.y)
  const pad = body ? 0 : 1.6
  return {
    left: Math.min(...x) - pad,
    right: Math.max(...x) + pad,
    top: Math.min(...y) - pad,
    bottom: Math.max(...y) + pad,
  }
}

export function align(parts: Item[], selected: Set<string>, edge: string) {
  const axis = edge === 'left' || edge === 'right' || edge.endsWith('x') ? 'x' : 'y'
  const chosen = parts.filter((p) => selected.has(p.ref))
  if (chosen.length < 2 || chosen.some((p) => p.locked))
    throw Error('Выберите минимум две незакреплённые позиции')
  const ordered = chosen
    .map((item) => {
      const b = bounds(item)
      const offset =
        edge === 'left' || edge === 'right' || edge === 'top' || edge === 'bottom'
          ? b[edge]
          : axis === 'x'
            ? (b.left + b.right) / 2
            : (b.top + b.bottom) / 2
      return { item, offset, pos: item[axis] + offset }
    })
    .sort((a, b) => a.pos - b.pos)
  const min = ordered[0].pos,
    max = ordered.at(-1)!.pos
  const positions = new Map(
    ordered.map(({ item, offset }, i) => {
      const at = edge.startsWith('space')
        ? min + ((max - min) * i) / (ordered.length - 1)
        : edge === 'left' || edge === 'top'
          ? min
          : edge === 'right' || edge === 'bottom'
            ? max
            : (min + max) / 2
      return [item, { ...item, [axis]: +(at - offset).toFixed(6) }]
    }),
  )
  return parts.map((p) => positions.get(p) ?? p)
}
