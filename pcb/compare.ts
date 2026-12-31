import { checkBoard, type Board } from './board'
import { terminal } from './copper'

// Net indices are local to a single export. Compare names and membership instead.
function connections(board: Board) {
  const members = board.nets.map(() => [] as string[])
  for (const part of board.parts)
    for (const pin of part.pins) members[pin.net - 1].push(part.ref + '.' + pin.role)
  return board.nets.map((net, i) => ({
    key: JSON.stringify([[...net.names].sort(), net.external, members[i].sort()]),
    label: (net.names.join(' / ') || '#' + (i + 1)) + (net.external ? ' · стенд' : ''),
  }))
}

export function compareBoard(existing: Board, schematic: Board) {
  const board = checkBoard(existing)
  const before = connections(board)
  const after = connections(schematic)
  const incoming = new Map(schematic.parts.map((part) => [part.ref, part]))
  const changes: string[] = []
  const description = (part: Board['parts'][number]) =>
    [part.marking, part.manufacturer, part.revision, part.model3d].filter(Boolean).join(' · ')
  for (const part of board.parts) {
    const next = incoming.get(part.ref)
    if (!next) throw Error(part.ref + ' удалена или переименована. Сверьте обозначения до обновления.')
    incoming.delete(part.ref)
    if (
      part.package !== next.package ||
      part.pins.length !== next.pins.length ||
      (next.footprint && next.footprint !== part.footprint)
    )
      throw Error('Изменился корпус или состав выводов ' + part.ref)
    if (description(part) !== description(next))
      changes.push(part.ref + ' · ' + description(part) + ' → ' + description(next))
    part.marking = next.marking
    part.manufacturer = next.manufacturer
    part.model3d = next.model3d
    part.revision = next.revision
    const pins = new Map(next.pins.map((pin) => [pin.role, pin]))
    for (const pin of part.pins) {
      const match = pins.get(pin.role)
      const name = part.ref + '.' + pin.role
      if (
        !match ||
        (match.number !== undefined && (pin.number !== match.number || pin.pad !== match.pad)) ||
        (match.number === undefined && pin.number !== undefined && (part.package || !part.layout))
      )
        throw Error('Проверьте назначение площадки ' + name)
      const a = before[pin.net - 1],
        b = after[match.net - 1]
      if (a.key !== b.key) changes.push(name + ' · ' + a.label + ' → ' + b.label)
      if (pin.label !== match.label) changes.push(name + ' · ' + pin.label + ' → ' + match.label)
      pin.net = match.net
      pin.label = match.label
    }
  }
  for (const part of incoming.values()) {
    changes.push('Добавлена позиция ' + part.ref + ' · ' + part.marking)
    board.parts.push(part)
  }
  // The caller must display these exclusions and ask before accepting the candidate.
  const conflicts: string[] = []
  if ('tracks' in board) {
    const pads = new Map<string, number>()
    for (const part of board.parts)
      for (const pin of part.pins) if (pin.pad) pads.set(part.ref + '.' + pin.pad, pin.net)
    board.tracks = board.tracks.filter((track, i) => {
      const from = terminal(track.from),
        to = terminal(track.to)
      if (pads.get(from) === pads.get(to)) return true
      conflicts.push('Дорожка ' + (i + 1) + ' · ' + from + ' → ' + to + ' теперь соединяет разные сети')
      return false
    })
  }
  return { changes, conflicts, board: checkBoard({ ...board, nets: schematic.nets }) }
}

export function updateBoard(existing: Board, schematic: Board) {
  const result = compareBoard(existing, schematic)
  if (result.conflicts.length) throw Error(result.conflicts.join('\n'))
  return { changes: result.changes, board: result.board }
}
