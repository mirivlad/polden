import { logic, register, drive, sample } from './logic.mjs'
import assert from 'node:assert/strict'

// Fixed stimulus at the boundary of the CPU phase. No raster, DOS latch, or expansion cards.
export function memory(board, mode = 1024) {
  const v = Object.assign(Object.create(null), {
    VCC: 1,
    GND: 0,
    CPU: 1,
    DIS: 0,
    RAS: 1,
    'DOSEN/': 1,
    A16: 0,
    A17: 0,
    A18: 0,
  })
  for (let i = 0; i < 5; i++) v['IORQGE' + i + '/'] = 0
  const pins = (id, ns) => ns.map((n) => board[id].pins[n - 1])
  assert.equal(board.DD13.value, 'КР1858ВМ1(Z80)')
  assert.equal(board.DD36.value, 'MX29F004T(W27C512)')
  assert.equal(board.DD21.value, 'К555АП5')
  assert.equal(board.DD39.value, 'К555ИР23')
  const a = pins('DD13', [30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 1, 2, 3, 4, 5])
  const d = pins('DD13', [14, 15, 12, 8, 7, 9, 10, 13])
  const [mreq, iorq, rd, wr, reset, m1] = pins('DD13', [19, 20, 21, 22, 26, 27])
  drive(v, a, 0)
  drive(v, d, 0)
  v[mreq] = v[iorq] = v[rd] = v[wr] = v[m1] = 1
  assert.deepEqual(board.XP9.pins, ['GND', 'DD82_13'])
  assert.deepEqual(board.R75.pins, ['VCC', 'DD82_13'])
  assert.deepEqual(board.VD12.pins, ['RES/', 'DD82_13'])
  assert.deepEqual(board.R17.pins, ['GND', 'CSROMCE'])
  v.CSROMCE = 0
  const low = register(board.DD62, v),
    high = register(board.DD22, v)
  v[reset] = v.DD82_13 = 0
  for (const key of ['B1', 'B2', 'B3', 'B4', 'B5', 'B9', 'B10', 'B11', 'B14', 'B15', 'B16', 'B17', 'DD8_1'])
    v[key] = 0
  // Series resistors are connections in this settled-level test.
  for (const id of ['R23', 'R24']) {
    const [dest, src] = board[id].pins
    assert.equal(board[id].value, '470Ω')
    for (const key of ['DD50', 'DD85']) {
      board = { ...board, [key]: { ...board[key], pins: board[key].pins.map((n) => (n === dest ? src : n)) } }
    }
  }
  const ids = [1, 16, 17, 18, 19, 24, 29, 30, 33, 49, 50, 51, 61, 63, 64, 65, 82, 83, 84, 85, 97, 105].map(
    (n) => 'DD' + n,
  )
  const compile = logic(board, ids, v)
  const sram = ['DD25', 'DD28'].map((id) => {
    assert.equal(board[id].value, 'AS6C4008-55PCN')
    const [ce, oe, we] = pins(id, [22, 24, 29])
    return {
      id,
      ce,
      oe,
      we,
      bytes: new Uint8Array(524288),
      addr: pins(id, [12, 11, 10, 9, 8, 7, 6, 5, 27, 26, 23, 25, 4, 28, 3, 31, 2, 30, 1]),
      data: pins(id, [13, 14, 15, 17, 18, 19, 20, 21]),
    }
  })
  const rom = {
    addr: pins('DD36', [12, 11, 10, 9, 8, 7, 6, 5, 27, 26, 23, 25, 4, 28, 29, 3, 2, 30, 1]),
    data: pins('DD36', [13, 14, 15, 17, 18, 19, 20, 21]),
    bytes: new Uint8Array(524288).fill(255),
  }
  const [ce, oe] = pins('DD36', [22, 24])
  const bufferIn = pins('DD21', [2, 4, 6, 8, 11, 13, 15, 17]),
    bufferOut = pins('DD21', [18, 16, 14, 12, 9, 7, 5, 3])
  const latchIn = pins('DD39', [3, 4, 7, 8, 13, 14, 17, 18]),
    latchOut = pins('DD39', [2, 5, 6, 9, 12, 15, 16, 19])
  const [enable1, enable2] = pins('DD21', [1, 19])
  const [output, clock] = pins('DD39', [1, 11])
  const io = ['/IOW', 'WRH', 'IOR', 'RDH']
  const evaluate = compile([
    '7FFD',
    ...io,
    ce,
    oe,
    ...rom.addr,
    enable1,
    enable2,
    output,
    clock,
    ...sram.flatMap((r) => [...r.addr, r.ce, r.we, r.oe]),
  ])
  function latch() {
    evaluate()
    low()
    high()
  }
  function clear() {
    v[reset] = v.DD82_13 = 0
    latch()
    v[reset] = 1
    v.DD82_13 = Number(mode === 1024)
    latch()
  }
  clear()
  function port(address, byte, ack = false) {
    drive(v, a, address)
    v[m1] = Number(!ack)
    v[iorq] = 0
    v[rd] = Number(byte !== undefined || ack)
    v[wr] = Number(byte === undefined || ack)
    if (byte !== undefined) drive(v, d, byte)
    latch()
    const signals = io.filter((key) => !v[key])
    const selected = v['7FFD']
    v[m1] = v[iorq] = v[rd] = v[wr] = 1
    latch()
    return { signals, selected }
  }
  function access(address, byte) {
    const read = byte === undefined
    drive(v, a, address)
    v[mreq] = 0
    v[rd] = Number(!read)
    v[wr] = Number(read)
    evaluate()
    const romOn = !v[ce] && !v[oe]
    const chips = sram.filter((r) => !v[r.ce])
    if (chips.length !== 1) throw Error('RCS · ' + chips.map((r) => r.id + '.22').join(' + '))
    const ram = chips[0]
    const offset = sample(v, ram.addr)
    const write = !v[ram.we]
    const buffer = !v[enable1] && !v[enable2]
    if (write !== buffer || (!write && !v[ram.oe] && buffer)) throw Error(ram.id + ' ↔ DD21 · шина Q')
    if ((!v[output] && romOn) || (!read && (!v[output] || romOn)))
      throw Error('DD13 / DD36 / DD39 · конфликт D')
    let result
    if (romOn) {
      const physical = sample(v, rom.addr)
      drive(v, rom.data, rom.bytes[physical])
      result = { id: 'DD36', offset: physical, byte: sample(v, d) }
    } else if (write) {
      if (read) throw Error('Запись при чтении')
      drive(v, d, byte)
      drive(v, bufferOut, sample(v, bufferIn))
      ram.bytes[offset] = sample(v, ram.data)
    } else if (!v[output]) {
      if (v[ram.oe] || v[clock]) throw Error('DD39 · нет данных или фронта')
      drive(v, ram.data, ram.bytes[offset])
      v.RAS = 0
      evaluate()
      if (!v[clock]) throw Error('DD39.11 · нет фронта')
      drive(v, latchOut, sample(v, latchIn))
      byte = sample(v, d)
      v.RAS = 1
    } else if (read) throw Error('DD13 · D = Z')
    v[mreq] = v[rd] = v[wr] = 1
    return result ?? { id: ram.id, offset, byte }
  }
  return { access, port, clear, v, rom, sram }
}
