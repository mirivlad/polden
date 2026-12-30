import { z } from 'zod'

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
export type Board = z.infer<typeof boardFormat>
export type Item = Board['parts'][number]
export function checkBoard(data: unknown) {
  const result = boardFormat.safeParse(data)
  if (!result.success) throw Error('Ожидается проект Полдень-ПП версии 1')
  const board = result.data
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
