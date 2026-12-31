import { checkBoard, type Board } from '../../pcb/board'
import { roleOf } from '../../components/part'
import { networks } from './circuit'
import { pinsOf, type Project } from './project'
import { catalog } from './catalog'

export function transfer(p: Project): Board {
  const nodes = networks(p)
  const aliases = new Map<string, Set<string>>(),
    external = new Set<string>()
  function label(key: string, value: string) {
    const net = nodes.get(key)!
    if (!aliases.has(net)) aliases.set(net, new Set())
    if (value) aliases.get(net)!.add(value)
  }
  for (const l of p.labels) if (l.at) label(l.at, l.text)
  for (const c of p.components) {
    if (c.model === 'PWR') label(c.id + '.p', 'VCC')
    if (c.model === 'G') label(c.id + '.g', 'GND')
    if (c.lab) for (const pin of pinsOf(p, c)) external.add(nodes.get(c.id + '.' + pin)!)
  }
  // Export connectivity before excluding the bench. A branch may terminate at a probe or source.
  const ids = new Map<string, number>(),
    nets: Board['nets'] = []
  function net(key: string) {
    const root = nodes.get(key)
    if (!root) throw Error('Не найден вывод ' + key)
    if (!ids.has(root)) {
      nets.push({ names: [...(aliases.get(root) ?? [])], external: external.has(root) })
      ids.set(root, nets.length)
    }
    return ids.get(root)!
  }
  const parts: Board['parts'] = []
  for (const c of p.components) {
    if (c.lab || c.model === 'G' || c.model === 'PWR') continue
    const part = c.part,
      pkg = part?.package
    const pins =
      pkg && part
        ? pkg.pins.map((pin) => {
            const role = roleOf(part, pin.number)
            return {
              role,
              label: pin.label,
              number: pin.number,
              pad: pin.pad ?? String(pin.number),
              net: net(c.id + '.' + role),
            }
          })
        : pinsOf(p, c).map((role) => ({ role, label: role, net: net(c.id + '.' + role) }))
    const i = parts.length
    parts.push({
      ref: c.id,
      marking: part?.marking ?? catalog[c.model]?.name ?? c.model,
      manufacturer: part?.manufacturer,
      revision: part?.revision,
      package: pkg?.name,
      footprint: pkg?.footprint,
      model3d: pkg?.model3d,
      pins,
      x: 12 + (i % 5) * 24,
      y: 32 + Math.floor(i / 5) * Math.min(60, 1960 / Math.ceil(p.components.length / 5)),
    })
  }
  return checkBoard({
    format: 'polden.pcb/1',
    title: p.title,
    width: 120,
    height: Math.max(80, Math.min(2000, Math.ceil(parts.length / 5) * 60 + 8)),
    parts,
    nets,
  })
}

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

export function updateBoard(existing: Board, schematic: Board) {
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
  // Existing tracks must still connect pads of the same net. Never silently drop copper.
  return { changes, board: checkBoard({ ...board, nets: schematic.nets }) }
}
