import { readFileSync } from 'node:fs'
import { open } from '../../../dist/project.js'
import { networks } from '../../../dist/circuit.js'

// Read the saved sheet, including any wiring changes made in the editor.
export async function sheet(path) {
  const p = await open(readFileSync(path))
  const nodes = networks(p)
  const names = new Map()
  for (const label of p.labels) {
    if (!label.at) continue
    const root = nodes.get(label.at)
    const previous = names.get(root)
    if (previous && previous !== label.text) throw Error(previous + ' ↔ ' + label.text + ' · ' + label.at)
    names.set(root, label.text)
  }
  const board = Object.create(null)
  for (const c of p.components) {
    if (c.model !== 'REF') throw Error(c.id + ' · требуется справочная схема V3')
    board[c.id] = {
      value: c.part.marking,
      pins: c.part.package.pins.map((pin) => {
        const net = nodes.get(c.id + '.p' + pin.number)
        if (!net) throw Error(c.id + '.' + pin.number)
        return names.get(net) ?? net
      }),
    }
  }
  return board
}
