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
