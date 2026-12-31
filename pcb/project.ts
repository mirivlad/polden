import { assign, checkBoard, type Board, type Item } from './board'
import { routed, type Point } from './copper'
import type { Footprint } from '../components/footprints'

export function blank(title = 'Новая плата', width = 100, height = 70, thickness = 1.6) {
  return checkBoard(
    routed({
      format: 'polden.pcb/2',
      title,
      width,
      height,
      mechanics: { thickness, holes: [], connectors: [] },
      parts: [],
      nets: [],
    }),
  )
}

// Pin.net is a 1-based index. Reindex only when a net has lost its last member.
function compact(board: Board) {
  const used = new Set(board.parts.flatMap((p) => p.pins.map((pin) => pin.net)))
  const remap = new Map<number, number>()
  board.nets = board.nets.filter((_, i) => {
    if (!used.has(i + 1)) return false
    remap.set(i + 1, remap.size + 1)
    return true
  })
  for (const part of board.parts) for (const pin of part.pins) pin.net = remap.get(pin.net)!
}

function isolated(board: Board) {
  return board.nets.push({ names: [], external: false })
}

export function nextRef(board: Board, footprint: Footprint) {
  const prefix = footprint.name.startsWith('PinHeader')
    ? 'J'
    : footprint.name.startsWith('DIP')
      ? 'U'
      : footprint.name.startsWith('TO-')
        ? 'Q'
        : footprint.name.startsWith('LED')
          ? 'LED'
          : footprint.name[0]
  let i = 1
  while (board.parts.some((part) => part.ref === prefix + i)) i++
  return prefix + i
}

export function component(
  board: Board,
  footprint: Footprint,
  ref: string,
  marking: string,
  at: Point,
  previous?: string,
) {
  const next = structuredClone(board)
  const old = next.parts.find((p) => p.ref === previous)
  if (old?.locked) throw Error('Снимите фиксацию позиции')
  if (
    old &&
    (old.pins.length !== footprint.pads.length ||
      old.pins.some((p) => !footprint.pads.some((q) => q.pad === p.pad)))
  )
    throw Error(
      'Для замены нужны те же номера площадок. Для другого корпуса удалите позицию и добавьте новую.',
    )
  const item: Item = {
    ref,
    marking,
    ...at,
    pins:
      old?.pins ??
      footprint.pads.map(({ pad }) => ({
        role: 'pin' + pad,
        label: pad,
        number: Number(pad),
        pad,
        net: isolated(next),
      })),
  }
  assign(item, footprint)
  if (old) {
    if (footprint.name === old.footprint) item.layout = old.layout
    next.parts[next.parts.indexOf(old)] = item
    renameEnds(next, old.ref, ref)
  } else next.parts.push(item)
  return checkBoard(next)
}

function renameEnds(board: Board, from: string, to: string) {
  if (board.format !== 'polden.pcb/3') return
  for (const t of board.tracks) for (const end of [t.from, t.to]) if (end.ref === from) end.ref = to
}

export function properties(board: Board, id: string, ref: string, marking: string, manufacturer: string) {
  const next = structuredClone(board)
  const item = next.parts.find((p) => p.ref === id)!
  item.ref = ref
  item.marking = marking
  if (manufacturer) item.manufacturer = manufacturer
  else delete item.manufacturer
  renameEnds(next, id, ref)
  return checkBoard(next)
}

export function removeParts(board: Board, ids: Set<string>) {
  const next = structuredClone(board)
  if (next.parts.some((p) => ids.has(p.ref) && p.locked))
    throw Error('В выделении есть фиксированные позиции')
  next.parts = next.parts.filter((p) => !ids.has(p.ref))
  if (next.format === 'polden.pcb/3')
    next.tracks = next.tracks.filter((t) => !ids.has(t.from.ref) && !ids.has(t.to.ref))
  compact(next)
  return checkBoard(next)
}

export function network(board: Board, id: number, names: string[], members: Set<string>) {
  if (!members.size) throw Error('Отметьте хотя бы один вывод')
  const next = structuredClone(board)
  const target = id || isolated(next)
  next.nets[target - 1].names = names
  for (const part of next.parts)
    for (const pin of part.pins) {
      if (members.has(part.ref + '.' + pin.role)) pin.net = target
      else if (pin.net === target) pin.net = isolated(next)
    }
  compact(next)
  // checkBoard rejects tracks bridging different nets, preserving the original on conflict.
  return checkBoard(next)
}
