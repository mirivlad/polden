import { z } from 'zod'
import { resolveTracks, edges, inside, gap, checkOutline } from './copper'

// The PCB workspace only needs package contacts, nets and positions in millimetres.
const name = z.string().min(1).max(256)
const coordinate = z.number().finite().min(-2000).max(2000)
const point = { x: coordinate, y: coordinate }
const pin = z.strictObject({
  role: name,
  label: name,
  number: z.int().min(1).max(256).optional(),
  pad: name.optional(),
  net: z.int().min(1),
})
const part = z.strictObject({
  ref: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/),
  marking: name,
  locked: z.literal(true).optional(),
  manufacturer: name.optional(),
  revision: name.optional(),
  package: name.optional(),
  footprint: name.optional(),
  model3d: name.optional(),
  pins: z.array(pin).max(256),
  ...point,
  layout: z
    .array(z.strictObject({ pad: name, ...point }))
    .min(1)
    .max(256)
    .optional(),
})
export const boardFormat = z.strictObject({
  format: z.literal('polden.pcb/1'),
  title: name,
  width: z.number().min(10).max(2000),
  height: z.number().min(10).max(2000),
  parts: z.array(part).max(500),
  nets: z.array(z.strictObject({ names: z.array(name), external: z.boolean() })).max(128000),
})
export const boardSchema = z.toJSONSchema(boardFormat)
const size = z.number().min(0.1).max(2000)
const mechanics = z.strictObject({
  thickness: size.max(100),
  holes: z.array(z.strictObject({ ...point, diameter: size })).max(64),
  connectors: z
    .array(z.strictObject({ ...point, name: name.max(48), width: size, depth: size, height: size }))
    .max(64),
})
export type Mechanics = z.infer<typeof mechanics>
const boardV2 = boardFormat.extend({ format: z.literal('polden.pcb/2'), mechanics })
export const mechanicalSchema = z.toJSONSchema(boardV2)
const end = z.strictObject({ ref: part.shape.ref, pad: name })
const track = z.strictObject({
  from: end,
  to: end,
  layer: z.enum(['F.Cu', 'B.Cu']),
  width: z.number().min(0.05).max(10),
  bends: z.array(z.strictObject(point)).max(128),
})
const rules = z.strictObject({
  drill: z.number().min(0.1).max(10),
  diameter: z.number().min(0.2).max(12),
  clearance: z.number().min(0.05).max(10),
})
const boardV3 = boardV2.extend({ format: z.literal('polden.pcb/3'), rules, tracks: z.array(track).max(4096) })
export const copperSchema = z.toJSONSchema(boardV3)
const boardV4 = boardV3.extend({
  format: z.literal('polden.pcb/4'),
  outline: z.array(z.strictObject(point)).min(3).max(128),
})
export const outlineSchema = z.toJSONSchema(boardV4)
export type Track = z.infer<typeof track>
export type Routed = z.infer<typeof boardV3> | z.infer<typeof boardV4>
const versions = z.discriminatedUnion('format', [boardFormat, boardV2, boardV3, boardV4])
export type Board = z.infer<typeof versions>
export type Item = Board['parts'][number]
export function checkBoard(data: unknown) {
  const result = versions.safeParse(data)
  if (!result.success) throw Error('Ожидается проект Полдень-ПП версии 1, 2, 3 или 4')
  const board = result.data
  if ('outline' in board) checkOutline(board.outline, board.width, board.height)
  if (board.format !== 'polden.pcb/1') {
    const { holes, connectors } = board.mechanics
    holes.forEach(({ x, y, diameter }, i) => {
      if (
        Math.min(x, y, board.width - x, board.height - y) <= diameter / 2 ||
        ('outline' in board &&
          (!inside({ x, y }, board.outline) ||
            edges(board.outline).some((e) => gap(e, { a: { x, y }, b: { x, y } }) <= diameter / 2)))
      )
        throw Error('Отверстие ' + (i + 1) + ' выходит за контур')
      if (holes.slice(0, i).some((h) => Math.hypot(x - h.x, y - h.y) <= (diameter + h.diameter) / 2))
        throw Error('Пересечение отверстий')
    })
    for (const c of connectors) {
      if ('outline' in board) {
        const rect = [-1, 1].flatMap((i) =>
          [-1, 1].map((j) => ({ x: c.x + (i * c.width) / 2, y: c.y + (j * c.depth) / 2 })),
        )
        const corners = [rect[0], rect[1], rect[3], rect[2]]
        if (
          !corners.some((p) => inside(p, board.outline)) &&
          !board.outline.some((p) => inside(p, corners)) &&
          !edges(board.outline).some((e) => edges(corners).some((f) => gap(e, f) === 0))
        )
          throw Error(c.name + ' вне платы')
      }
      if (
        c.x + c.width / 2 <= 0 ||
        c.y + c.depth / 2 <= 0 ||
        c.x - c.width / 2 >= board.width ||
        c.y - c.depth / 2 >= board.height
      )
        throw Error(c.name + ' вне платы')
      if (
        holes.some(
          (h) =>
            Math.hypot(
              Math.max(0, Math.abs(h.x - c.x) - c.width / 2),
              Math.max(0, Math.abs(h.y - c.y) - c.depth / 2),
            ) <=
            h.diameter / 2,
        )
      )
        throw Error(c.name + ' закрывает отверстие')
    }
    if (new Set(connectors.map((c) => c.name)).size !== connectors.length)
      throw Error('Повторное обозначение разъёма')
  }
  const refs = new Set<string>(),
    names = new Set<string>(),
    used = new Set<number>()
  for (const net of board.nets)
    for (const name of net.names) {
      if (names.has(name)) throw Error('Повторная метка сети ' + name)
      names.add(name)
    }
  for (const part of board.parts) {
    if (refs.has(part.ref)) throw Error('Повторное обозначение ' + part.ref)
    refs.add(part.ref)
    const roles = new Set<string>(),
      numbers = new Set<number>(),
      pads = new Set<string>()
    for (const pin of part.pins) {
      if (pin.net > board.nets.length || roles.has(pin.role))
        throw Error('Проверьте соединение ' + part.ref + '.' + pin.role)
      roles.add(pin.role)
      used.add(pin.net)
      if (pin.number !== undefined) {
        if (!pin.pad || pads.has(pin.pad) || numbers.has(pin.number))
          throw Error('Проверьте выводы ' + part.ref)
        pads.add(pin.pad)
        numbers.add(pin.number)
      } else if (pin.pad) throw Error('Не указан номер вывода ' + part.ref)
    }
    if (part.layout) {
      if (
        !part.footprint ||
        part.layout.length !== part.pins.length ||
        part.layout.some((p) => !pads.delete(p.pad))
      )
        throw Error('Площадки не совпадают с выводами ' + part.ref)
    }
  }
  if (used.size !== board.nets.length) throw Error('Обнаружена сеть без выводов')
  if ('tracks' in board) {
    if (board.rules.drill >= board.rules.diameter)
      throw Error('Диаметр площадки должен превышать диаметр сверла')
    if (board.tracks.reduce((n, t) => n + t.bends.length + 1, 0) > 16000)
      throw Error('Больше 16 000 сегментов')
    resolveTracks(board)
  }
  return board
}
export function netName(board: Board, id: number) {
  return board.nets[id - 1].names.join(' / ') || '#' + id
}
export function bom(board: Board) {
  const rows = [
    [
      'Обозначение',
      'Маркировка',
      'Изготовитель',
      'Редакция',
      'Корпус',
      'Посадочное место',
      'Площадки проверены',
    ],
    ...board.parts.map((c) => [
      c.ref,
      c.marking,
      c.manufacturer,
      c.revision,
      c.package,
      c.footprint,
      c.layout ? 'да' : 'нет',
    ]),
  ]
  return (
    '\ufeff' +
    rows
      .map((row) =>
        row
          .map((cell) => '"' + (cell ?? '').replace(/^(?=\s*[=+@-])/, "'").replaceAll('"', '""') + '"')
          .join(';'),
      )
      .join('\r\n')
  )
}

export function assign(item: Item, footprint: { name: string; pads: NonNullable<Item['layout']> }) {
  if (item.footprint && item.footprint.split(':').at(-1) !== footprint.name)
    throw Error('Ожидается ' + item.footprint)
  const pins = new Set(item.pins.map((p) => p.pad))
  if (
    pins.has(undefined) ||
    footprint.pads.length !== item.pins.length ||
    footprint.pads.some((p) => !pins.delete(p.pad))
  )
    throw Error('Площадки не совпадают с выводами ' + item.ref)
  const middle = (a: number[]) => (Math.max(...a) + Math.min(...a)) / 2
  const dx = middle(footprint.pads.map((p) => p.x)),
    dy = middle(footprint.pads.map((p) => p.y))
  const layout = footprint.pads.map((p) => ({ ...p, x: p.x - dx, y: p.y - dy }))
  if (
    !name.safeParse(footprint.name).success ||
    layout.some((p) => !coordinate.safeParse(p.x).success || !coordinate.safeParse(p.y).success)
  )
    throw Error('Проверьте имя и размеры посадочного места')
  item.footprint ??= footprint.name
  item.layout = layout
}

// A schematic without a package has logical roles only. Never infer their numbering from array order.
export function manualPads(item: Item) {
  return !item.package && !item.revision && (item.pins.every((p) => !p.number) || !!item.layout)
}
export function place(
  item: Item,
  footprint: { name: string; pads: NonNullable<Item['layout']> },
  mapping?: number[],
) {
  const copy = { ...item }
  if (mapping) {
    if (
      !manualPads(item) ||
      mapping.length !== item.pins.length ||
      mapping.some((n) => !Number.isInteger(n) || n < 1 || n > item.pins.length)
    )
      throw Error('Укажите номер площадки для каждого вывода')
    if (new Set(mapping).size !== mapping.length) throw Error('Каждому выводу нужна отдельная площадка')
    copy.pins = item.pins.map((pin, i) => ({ ...pin, number: mapping[i], pad: String(mapping[i]) }))
    if (item.layout) delete copy.footprint
  }
  assign(copy, footprint)
  Object.assign(item, copy)
}
