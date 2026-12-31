import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { open } from '../dist/project.js'
import { networks } from '../dist/circuit.js'
import { transfer } from '../dist/pcb-transfer.js'
import { assign, bom, checkBoard } from '../dist/board.js'

const project = async (name) => open(await readFile('dist/Examples/' + name))
test('PCB transfer preserves every device net including branches at lab connections', async () => {
  for (const file of await readdir('dist/Examples')) {
    if (!file.endsWith('.psim')) continue
    const p = await project(file)
    const board = checkBoard(JSON.parse(JSON.stringify(transfer(p))))
    const nodes = networks(p),
      from = new Map(),
      to = new Map()
    const expected = p.components.filter((c) => !c.lab && !['G', 'PWR'].includes(c.model))
    assert.deepEqual(
      board.parts.map((c) => c.ref),
      expected.map((c) => c.id),
      file,
    )
    for (const c of expected) {
      const row = board.parts.find((r) => r.ref === c.id)
      const keys = [...nodes.keys()].filter((k) => k.startsWith(c.id + '.'))
      assert.equal(row.pins.length, keys.length, file)
      for (const pin of row.pins) {
        const root = nodes.get(c.id + '.' + pin.role)
        assert.ok(root)
        if (c.part) assert.equal(pin.number, c.part.behavior.ports[pin.role] ?? Number(pin.role.slice(1)))
        if (from.has(root)) assert.equal(from.get(root), pin.net, file)
        if (to.has(pin.net)) assert.equal(to.get(pin.net), root, file)
        from.set(root, pin.net)
        to.set(pin.net, root)
      }
    }
    assert.equal(board.nets.length, from.size)
  }
})
test('Z80 device BOM, physical A0, explicit missing mappings and invalid projects', async () => {
  const b = transfer(await project('z80-chips.psim'))
  assert.equal(b.nets.length, 45)
  assert.deepEqual(
    b.parts.flatMap((c) =>
      c.pins.filter((p) => b.nets[p.net - 1].names.includes('A0')).map((p) => c.ref + '.' + p.number),
    ),
    ['CPU1.30', 'ROM1.10', 'RAM1.10'],
  )
  assert.doesNotMatch(bom(b), /ZGEN1|ZIO1|V1"/)
  assert.doesNotMatch(JSON.stringify(b), /firmware|resources|sha256/)
  assert.throws(() => assign(b.parts[0], { name: 'bad', pads: [{ pad: '1', x: 0, y: 0 }] }), /Площадки/)
  b.parts[0].pins[0].net = 999
  assert.throws(() => checkBoard(b), /соединение/)
  const pico = transfer(await project('pico.psim')).parts.find((p) => p.ref === 'PICO1')
  assert.ok(pico.pins.every((p) => !p.number && !p.pad))
})

test('CAD converts Y once, subtracts asymmetric holes and preserves overhang', async () => {
  const { housingModel } = await import('../dist/mechanical.js')
  const board = transfer(await project('z80-chips.psim'))
  assert.equal(housingModel(board).features[1].params.depth, 1.6)
  const port = { name: 'X1', x: 10, y: 2, width: 6, depth: 10, height: 4 }
  const holes = [{ x: 16, y: 8, diameter: 2 }]
  const mechanical = {
    ...board,
    format: 'polden.pcb/2',
    mechanics: { thickness: 2, holes, connectors: [port] },
  }
  const { features } = housingModel(mechanical)
  assert.deepEqual(features[0].params.sketch.points.p9, [16, 72])
  assert.equal(features[1].params.regions[0].area, 9600 - Math.PI)
  assert.deepEqual(features[3].params.regions[0].c, [10, 78, 0])
  assert.equal(features[3].params.depth, 4)
  holes.push({ x: 16, y: 9, diameter: 2 })
  assert.throws(() => housingModel(mechanical), /Пересечение/)
  holes.pop()
  port.x = 16
  port.y = 8
  assert.throws(() => housingModel(mechanical), /закрывает/)
  port.y = -20
  assert.throws(() => housingModel(mechanical), /вне платы/)
})

test('Linked board compares physical nets, keeps placement, constraints and copper, rejects ambiguity', async () => {
  const { updateBoard, compareBoard } = await import('../dist/pcb-transfer.js')
  const board = checkBoard(JSON.parse(await readFile('tests/pcb/divider.ppcb')))
  board.parts[0].locked = true
  const original = structuredClone(board)
  const next = structuredClone(board)
  next.nets.reverse()
  for (const part of next.parts) {
    part.x = 0
    delete part.locked
    delete part.layout
    delete part.footprint
    for (const pin of part.pins) {
      delete pin.number
      delete pin.pad
      pin.net = next.nets.length + 1 - pin.net
    }
  }
  assert.deepEqual(updateBoard(board, next).changes, [])
  next.nets[0].names = ['OUT']
  const result = updateBoard(board, next)
  assert.match(result.changes.join(' '), /OUT/)
  assert.deepEqual(result.board.tracks, board.tracks)
  assert.deepEqual(result.board.rules, board.rules)
  assert.deepEqual(result.board.mechanics, board.mechanics)
  assert.equal(result.board.parts[0].locked, true)
  assert.deepEqual(result.board.parts[0].layout, board.parts[0].layout)
  assert.equal(result.board.parts[0].x, board.parts[0].x)
  assert.deepEqual(updateBoard(result.board, next).changes, [])
  assert.deepEqual(board, original)
  const rename = structuredClone(next)
  rename.parts[0].ref = 'J1'
  assert.throws(() => updateBoard(board, rename), /V1/)
  const [a, b] = next.parts[0].pins
  ;[a.net, b.net] = [b.net, a.net]
  assert.throws(() => updateBoard(board, next), /дорожк/i)
  const preview = compareBoard(board, next)
  assert.equal(preview.conflicts.length, 2)
  assert.deepEqual(preview.board.tracks, [original.tracks[1]])
  assert.deepEqual(board, original)
  const z = transfer(await project('z80-chips.psim'))
  const conflict = structuredClone(z)
  conflict.parts[0].pins[0].pad = '101'
  assert.throws(() => updateBoard(z, conflict), /CPU1/)
})
