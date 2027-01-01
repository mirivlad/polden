import { bounds, graphics } from './profiles'
import { parse, type List, all, atom, field } from '../components/kicad'
import { checkBoard, type Board, type Track } from './board'
import { gap, inspectCopper, resolveTracks, routed, type Point } from './copper'

function mm(v: number) {
  return Number(v.toFixed(6))
}
const xy = (p: Point) => mm(p.x) + ' ' + mm(p.y)
function quoted(text: string) {
  if (/[\x00-\x1f]/.test(text)) throw Error('Недопустимый символ в имени')
  return JSON.stringify(text)
}
function netNames(b: Board) {
  const used = new Set(b.nets.flatMap((n) => n.names))
  return b.nets.map((n, i) => {
    if (n.names.length) return n.names[0]
    let key = 'POLDEN_' + (i + 1)
    while (used.has(key)) key += '_'
    used.add(key)
    return key
  })
}
const layers =
  '(layers (0 "F.Cu" signal) (2 "B.Cu" signal) (5 "F.SilkS" user) (7 "B.SilkS" user) (1 "F.Mask" user) (3 "B.Mask" user) (25 "Edge.Cuts" user) (35 "F.Fab" user))'

export function exportBoard(data: Board) {
  const b = routed(checkBoard(data))
  const { errors } = inspectCopper(b)
  if (errors.length) throw Error('Исправьте перед передачей · ' + errors[0])
  const names = netNames(b)
  const { diameter, drill } = b.rules
  const lines = [
    '(kicad_pcb (version 20241229) (generator "polden")',
    '(general (thickness ' + mm(b.mechanics.thickness) + '))',
    layers,
    '(setup (pad_to_mask_clearance 0))',
    '(net 0 "")',
    ...names.map((n, i) => '(net ' + (i + 1) + ' ' + quoted(n) + ')'),
    'outline' in b
      ? '(gr_poly (pts ' +
        b.outline.map((p) => '(xy ' + xy(p) + ')').join(' ') +
        ') (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts"))'
      : '(gr_rect (start 0 0) (end ' +
        mm(b.width) +
        ' ' +
        mm(b.height) +
        ') (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts"))',
  ]
  for (const p of b.parts) {
    const layout = p.layout!
    const top = mm(Math.min(bounds(p).top, Math.min(...layout.map((q) => q.y)) - diameter / 2) - 1.6)
    lines.push(
      '(footprint ' + quoted(p.footprint!.split(':').at(-1)!) + ' (layer "F.Cu") (at ' + xy(p) + ')',
      '(property "Reference" ' +
        quoted(p.ref) +
        ' (at 0 ' +
        top +
        ') (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))',
      '(property "Value" ' +
        quoted(p.marking) +
        ' (at 0 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))',
      '(attr through_hole)',
    )
    const art = graphics(p)
    if (art) {
      // F.Fab is a mechanical drawing. Keep distinct from actual copper and mask.
      for (const line of [[...art.body, art.body[0]], ...art.marks]) {
        for (let i = 1; i < line.length; i++) {
          const a = line[i - 1],
            z = line[i]
          lines.push(
            '(fp_line (start ' +
              xy(a) +
              ') (end ' +
              xy(z) +
              ') (stroke (width 0.1) (type default)) (layer "F.Fab"))',
          )
          const clear = layout.every((pad) => gap({ a, b: z }, { a: pad, b: pad }) > diameter / 2 + 0.3)
          if (clear)
            lines.push(
              '(fp_line (start ' +
                xy(a) +
                ') (end ' +
                xy(z) +
                ') (stroke (width 0.12) (type default)) (layer "F.SilkS"))',
            )
        }
      }
    }
    const pins = new Map(p.pins.map((i) => [i.pad, i]))
    for (const pad of layout) {
      const n = pins.get(pad.pad)!.net
      lines.push(
        '(pad ' +
          quoted(pad.pad) +
          ' thru_hole circle (at ' +
          xy(pad) +
          ') (size ' +
          mm(diameter) +
          ' ' +
          mm(diameter) +
          ') (drill ' +
          mm(drill) +
          ') (layers "*.Cu" "*.Mask") (net ' +
          n +
          ' ' +
          quoted(names[n - 1]) +
          '))',
      )
    }
    lines.push(')')
  }
  for (const h of b.mechanics.holes) {
    const d = mm(h.diameter)
    lines.push(
      '(gr_circle (center ' +
        xy(h) +
        ') (end ' +
        mm(h.x + d / 2) +
        ' ' +
        mm(h.y) +
        ') (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts"))',
    )
  }
  for (const t of resolveTracks(b).tracks) {
    for (let i = 1; i < t.points.length; i++)
      lines.push(
        '(segment (start ' +
          xy(t.points[i - 1]) +
          ') (end ' +
          xy(t.points[i]) +
          ') (width ' +
          mm(t.width) +
          ') (layer "' +
          t.layer +
          '") (net ' +
          t.net +
          '))',
      )
  }
  const text = lines.join('\n') + '\n)\n'
  if (new TextEncoder().encode(text).length > 8 * 1024 * 1024)
    throw Error('Для обмена требуется файл до 8 МиБ')
  return text
}
function one(row: List, key: string) {
  const values = all(row, key)
  if (values.length !== 1) throw Error('Проверьте поле ' + key)
  return values[0]
}
function value(row: List, i = 1) {
  const s = atom(row, i)
  if (!/^-?\d+(?:\.\d{1,6})?$/.test(s) || Math.abs(Number(s)) > 10000)
    throw Error('Недопустимый размер KiCad')
  return Number(s)
}
function pos(row: List, key: string) {
  const p = one(row, key)
  return { x: value(p), y: value(p, 2) }
}
function equal(a: number, b: number) {
  return Math.abs(a - b) < 0.000001
}
function pointsEqual(a: Point, b: Point) {
  return equal(a.x, b.x) && equal(a.y, b.y)
}

// Read a layout back into its original project. Membership, pad numbers and roles belong to the schematic.
export function readRouting(data: Board, text: string) {
  const b = routed(checkBoard(data))
  const doc = parse(text, 'kicad_pcb')
  if (field(doc, 'version') !== '20241229') throw Error('Поддерживается формат платы KiCad 9 (20241229)')
  for (const key of [
    'via',
    'arc',
    'zone',
    'group',
    'gr_arc',
    'gr_line',
    'gr_curve',
    'outline' in b ? 'gr_rect' : 'gr_poly',
    'gr_bbox',
    'gr_vector',
  ])
    if (all(doc, key).length) throw Error('Не поддерживается элемент платы ' + key)
  let matches = false
  if ('outline' in b) {
    const polygon = one(doc, 'gr_poly')
    const vertices = all(one(polygon, 'pts'), 'xy')
    const outline = b.outline
    matches =
      field(polygon, 'layer') === 'Edge.Cuts' &&
      vertices.length === outline.length &&
      vertices.every((p, i) => pointsEqual({ x: value(p), y: value(p, 2) }, outline[i]))
  } else {
    const rect = one(doc, 'gr_rect')
    matches =
      field(rect, 'layer') === 'Edge.Cuts' &&
      pointsEqual(pos(rect, 'start'), { x: 0, y: 0 }) &&
      pointsEqual(pos(rect, 'end'), { x: b.width, y: b.height })
  }
  if (!matches || !equal(value(one(one(doc, 'general'), 'thickness')), b.mechanics.thickness))
    throw Error('Изменились контур или толщина платы')
  const holes = b.mechanics.holes.slice()
  for (const c of all(doc, 'gr_circle')) {
    const a = pos(c, 'center'),
      z = pos(c, 'end')
    const i = holes.findIndex(
      (h) => pointsEqual(a, h) && equal(Math.hypot(a.x - z.x, a.y - z.y) * 2, h.diameter),
    )
    if (i < 0 || field(c, 'layer') !== 'Edge.Cuts') throw Error('Проверьте крепёжные отверстия')
    holes.splice(i, 1)
  }
  if (holes.length) throw Error('Отсутствуют крепёжные отверстия')
  const names = netNames(b)
  const expected = new Map(names.map((n, i) => [n, i + 1]))
  const nets = new Map<string, number>()
  for (const row of all(doc, 'net')) {
    const id = atom(row),
      name = atom(row, 2)
    if (id === '0' && name === '') continue
    const net = expected.get(name)
    if (!net || nets.has(id) || id === '0') throw Error('Изменилась сеть ' + name)
    nets.set(id, net)
    expected.delete(name)
  }
  if (expected.size) throw Error('Неполный список сетей')
  const parts = new Map(b.parts.map((p) => [p.ref, p]))
  for (const row of all(doc, 'footprint')) {
    const refs = all(row, 'property').filter((p) => atom(p) === 'Reference')
    if (refs.length !== 1 || field(row, 'layer') !== 'F.Cu')
      throw Error('Ожидается позиция на верхней стороне')
    const ref = atom(refs[0], 2),
      part = parts.get(ref)
    if (!part?.layout || atom(row) !== part.footprint?.split(':').at(-1))
      throw Error('Другая позиция или корпус ' + ref)
    parts.delete(ref)
    const at = one(row, 'at')
    const angle = at.length > 3 ? value(at, 3) : 0
    if (angle % 90) throw Error('Поддерживается поворот на кратный 90° угол')
    const turn = (angle * Math.PI) / 180
    if (part.locked && (angle % 360 || !equal(part.x, value(at)) || !equal(part.y, value(at, 2))))
      throw Error('Зафиксирована позиция ' + ref)
    part.x = value(at)
    part.y = value(at, 2)
    const pads = new Map(part.layout.map((p) => [p.pad, p]))
    for (const item of all(row, 'pad')) {
      const pad = atom(item),
        original = pads.get(pad),
        pin = part.pins.find((p) => p.pad === pad)
      const size = one(item, 'size'),
        net = one(item, 'net'),
        drill = one(item, 'drill')
      const location = pos(item, 'at')
      const layers = one(item, 'layers')
      if (
        !original ||
        !pin ||
        nets.get(atom(net)) !== pin.net ||
        atom(net, 2) !== names[pin.net - 1] ||
        atom(item, 2) !== 'thru_hole' ||
        atom(item, 3) !== 'circle' ||
        !pointsEqual(location, original) ||
        !equal(value(size), b.rules.diameter) ||
        !equal(value(size, 2), b.rules.diameter) ||
        drill.length !== 2 ||
        !equal(value(drill), b.rules.drill) ||
        !layers.includes('*.Cu')
      )
        throw Error('Проверьте площадку и сеть ' + ref + '.' + pad)
      original.x = mm(location.x * Math.cos(turn) + location.y * Math.sin(turn))
      original.y = mm(location.y * Math.cos(turn) - location.x * Math.sin(turn))
      pads.delete(pad)
    }
    if (pads.size) throw Error('Отсутствуют площадки ' + ref)
  }
  if (parts.size) throw Error('Неполный список позиций')
  b.tracks = []
  const pads = new Map<string, Track['from']>()
  for (const p of resolveTracks(b).pads.values()) {
    const key = p.net + ' ' + xy(p)
    if (pads.has(key)) throw Error('Наложение площадок ' + key)
    pads.set(key, { ref: p.ref, pad: p.pad })
  }
  const rows = all(doc, 'segment')
  if (rows.length > 16000) throw Error('Больше 16 000 сегментов')
  const edges = rows.map((row) => {
    const net = nets.get(field(row, 'net')),
      layer = field(row, 'layer')
    if (!net || (layer !== 'F.Cu' && layer !== 'B.Cu')) throw Error('Проверьте слой и сеть дорожки')
    return {
      net,
      layer: layer as Track['layer'],
      width: value(one(row, 'width')),
      a: pos(row, 'start'),
      b: pos(row, 'end'),
    }
  })
  // KiCad may reorder and reverse segments. Join only unambiguous chains on one layer and net.
  const node = (i: number, p: Point) => edges[i].layer + ' ' + edges[i].net + ' ' + xy(p)
  const end = (i: number, p: Point) => pads.get(edges[i].net + ' ' + xy(p))
  const adjacent = new Map<string, number[]>()
  for (const [i, e] of edges.entries()) {
    for (const p of [e.a, e.b]) {
      const key = node(i, p)
      if (!adjacent.has(key)) adjacent.set(key, [])
      adjacent.get(key)!.push(i)
    }
  }
  const used = new Set<number>()
  for (const [index, e] of edges.entries()) {
    if (used.has(index)) continue
    let i = index,
      p = end(i, e.a) ? e.a : e.b
    const from = end(i, p)
    if (!from) continue
    const bends: Point[] = []
    for (;;) {
      if (used.has(i) || edges[i].width !== e.width || bends.length > 128)
        throw Error('Петля, смена ширины или слишком длинная дорожка')
      used.add(i)
      const next = pointsEqual(p, edges[i].a) ? edges[i].b : edges[i].a
      const to = end(i, next)
      if (to) {
        b.tracks.push({ from, to, layer: e.layer, width: e.width, bends })
        break
      }
      const choices = adjacent.get(node(i, next))!
      if (choices.length !== 2) throw Error('Разрыв или ветвление вне площадки')
      bends.push(next)
      p = next
      i = choices.find((j) => j !== i) ?? i
    }
  }
  if (used.size !== edges.length) throw Error('Есть сегмент без начала на площадке')
  return checkBoard(b)
}
