// Create an editable inspection sheet from the two local tables, without bundling the user's archive.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { blank, open, serialize, pinPositions } from '../../../dist/project.js'
import { networks } from '../../../dist/circuit.js'

const board = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const project = blank('Pentagon 1024 ZP CE V3 · сети платы')
const refs = Object.keys(board).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
const groups = [refs.filter((k) => k.startsWith('DD')), refs.filter((k) => !k.startsWith('DD'))]
const names = new Map()
const mismatch = refs.filter((k) => board[k].package !== board[k].group)
function label(net) {
  if (!names.has(net)) {
    const key = net.replaceAll('*', 'STAR_')
    if ([...names.values()].includes(key)) throw Error('Совпали сети ' + net)
    names.set(net, key)
  }
  return names.get(net)
}
const source = 'Pentagon 1024 ZP Crocodile Edition V3 · UR4QBP · BOM + iBOM'
project.passport = {
  description:
    source +
    '. Для сверки соединений. Справочные корпуса без расчёта. Позиции на листе сгруппированы по обозначениям.',
  assembly:
    'Для DD восстановлена нумерация DIP от метки 1. Для остальных элементов номера P относятся к порядку площадок iBOM. Пустые имена оставлены без метки. Префикс * заменён на STAR_.',
  verification:
    'Корпуса взяты из CSV. Обозначение группы iBOM отличается у ' +
    mismatch.join(', ') +
    '. Проверьте исполнения перед сборкой.',
}
let top = -3000
for (const group of groups) {
  const dip = group === groups[0]
  const columns = dip ? 9 : 15
  for (let row = 0; row < group.length; row += columns) {
    const line = group.slice(row, row + columns)
    const half = Math.max(...line.map((id) => Math.ceil(board[id].pins.length / 2)))
    const y = top + half * 10
    for (const [col, id] of line.entries()) {
      const item = board[id],
        n = item.pins.length,
        h = Math.ceil(n / 2)
      const x = (col - (columns - 1) / 2) * (dip ? 600 : 520)
      const points = item.pins.map((_, i) => ({
        number: i + 1,
        x: i < h ? -120 : 120,
        y: 20 * ((i < h ? i : n - i - 1) - Math.floor(h / 2)),
      }))
      const part = {
        format: 'polden.part/1',
        marking: item.value,
        purpose: 'Проверка соединений',
        revision: '3.0',
        manufacturer: 'Не указан',
        source,
        license: 'Пользовательская документация · права не указаны',
        package: {
          name: item.package,
          pins: item.pins.map((_, i) => ({ number: i + 1, direction: 'passive', label: dip ? 'DIP' : 'P' })),
        },
        sections: [
          {
            name: '1',
            pins: points,
            graphics: [{ type: 'rect', x: -100, y: points[0].y - 20, x2: 100, y2: points[h - 1].y + 20 }],
          },
        ],
        behavior: { kind: 'reference', ports: {} },
        ratings: { conditions: dip ? 'Номера DIP от отметки 1' : 'Номера по порядку площадок iBOM' },
      }
      const c = { id, model: 'REF', params: {}, part, offsets: [{ x: 0, y: 0 }], x, y, turn: 0 }
      project.components.push(c)
      for (const [i, pin] of pinPositions(c, project).entries()) {
        const name = item.pins[i]
        if (name)
          project.labels.push({
            id: 'Net' + (project.labels.length + 1),
            text: label(name),
            at: pin.key,
            x: pin.x,
            y: pin.y,
          })
      }
    }
    top += half * 20 + 140
  }
}
const cpu = project.components.find((c) => c.id === 'DD13')
project.view = { x: cpu.x, y: cpu.y, zoom: 0.72 }
const data = serialize(project)
const copy = await open(Buffer.from(data))
assert.equal(serialize(copy), data)
const actual = networks(copy)
const seen = new Map()
for (const c of copy.components) {
  const pins = pinPositions(c, copy)
  for (const [i, point] of pins.entries()) {
    const name = board[c.id].pins[i] || point.key
    const net = actual.get(point.key)
    assert(net)
    if (seen.has(name)) assert.equal(seen.get(name), net)
    seen.set(name, net)
  }
}
assert.equal(new Set(seen.values()).size, seen.size)
console.log({
  components: refs.length,
  ICs: groups[0].length,
  pads: actual.size,
  labels: copy.labels.length,
  nets: names.size,
  mismatch: mismatch.length,
})
writeFileSync(process.argv[3], data)
