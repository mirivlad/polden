// Compare the editable FDC fixture with a user-supplied V3 iBOM. The fixture
// ends at the controller signals, before clock recovery and line drivers.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const board = JSON.parse(readFileSync(process.argv[2]))
const p = JSON.parse(readFileSync(new URL('../../../Examples/z80-disk.psim', import.meta.url)))
const wires = new Map(),
  reverse = new Map()
let contacts = 0
for (const id of ['DD82', 'DD88', 'DD89', 'DD90', 'DD91', 'DD98']) {
  const { part } = p.components.find((c) => c.id === id)
  const { value, pins } = board[id]
  assert.equal(part.marking, value.split('(')[0])
  assert.equal(part.package.pins.length, pins.length)
  for (const [role, n] of Object.entries(part.behavior.ports)) {
    if (id === 'DD82' && ![7, 8, 9, 10, 14].includes(n)) continue
    if (id === 'DD98' && [1, 2, 14, 15].includes(n)) continue // select enabled on fixture
    const key = id + '.' + role
    const line = p.labels.find((l) => l.at === key)?.text
    if (!line) continue
    const net = pins[n - 1]
    assert.ok(net, key)
    if (wires.has(net)) assert.equal(wires.get(net), line, key)
    if (reverse.has(line)) assert.equal(reverse.get(line), net, key)
    wires.set(net, line)
    reverse.set(line, net)
    contacts++
  }
}
for (const key of ['VCC', 'GND', 'A5', 'A6', 'A7', 'DRQ', ...Array.from({ length: 8 }, (_, i) => 'D' + i)])
  assert.equal(wires.get(key), key)
for (const [net, line] of Object.entries({
  'WR/': 'WR',
  'RD/': 'RD',
  'IOFDC/': 'IOFDC',
  'INEN/': 'INEN',
  '+12V': 'VDD',
  INRQ: 'IRQ',
  HRDY: 'HLT',
  DDEN: 'DDEN',
  CLKF: 'CLKF',
  S: 'RCLK',
  'RAWR/': 'RAW',
  FDQ8: 'HEAD',
  FDQ9: 'SIDE',
  FDQ13: 'SEL0',
  FDQ12: 'SEL1',
  FDQ11: 'SEL2',
  FDQ10: 'SEL3',
}))
  assert.equal(wires.get(net), line, net)
const bus = (key, n) => Array.from({ length: n }, (_, i) => key + i)
function includes(id, signals) {
  for (const signal of signals.split(' ')) assert.ok(board[id].pins.includes(signal), id + ' ' + signal)
}
includes('XP3', 'RDD WRD WRG/ STEP/ DIRC/ TRO0/ IP/ WRPT/ START/ SIDE/ *SELECT0/ *SELECT1/ SELECT2/ SELECT3/')
includes('JP13', 'SELECT0/ SELECT1/ *SELECT0/ *SELECT1/')
includes('XP4', 'VCC GND +12V')
includes('XP1', 'RED GREEN BLUE I')
includes('XP5', 'L_AUDIO GND R_AUDIO')
includes('XP11', 'TAPOUT GND TAPIN')
includes('XP2', 'KJ_UP KJ_DOWN KJ_LEFT KJ_RIGHT KJ_BTN1 KJ_BTN2 KJ_BTN3 KJ_D6')
includes('XP8', [...bus('KA', 8), ...bus('KD', 5)].join(' '))
includes('XP17', [...bus('HD', 16), ...bus('HA', 3), '/IOW /IOR /CS0 /CS1'].join(' '))
for (const [slot, id] of ['XP22', 'XP21', 'XP15', 'XP6'].entries())
  includes(
    id,
    [
      ...bus('A', 16),
      ...bus('D', 8),
      'INT/ MREQ/ WAIT/ RD/ WR/ DOSEN/',
      slot ? 'IORQ' + (slot - 1) + '/' : 'IORQ/',
      'IORQGE' + slot + '/',
    ].join(' '),
  )
console.log(contacts, 'fixture contacts,', wires.size, 'nets, V3 connector signals OK')
