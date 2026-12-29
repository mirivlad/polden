// Build ordinary editable components. The simulator receives only the saved project.
import { readFileSync, writeFileSync } from 'node:fs'
import { blank, serialize, pinPositions } from '../../../dist/project.js'
import { stockParts, offsets, binding } from '../../../dist/parts.js'
import { machineLevels, peripherals, machinePassport } from './machine.mjs'
import { binaryROM } from '../../../dist/firmware.js'

// Extra arguments select the XP9 strap and the diagnostic assembled from tests/z80/banks.asm.
const size = process.argv[4] === undefined ? undefined : Number(process.argv[4])
if (
  size !== undefined &&
  (![128, 1024].includes(size) || !process.argv[5] || process.argv[2] === '--compact')
)
  throw Error('assemble.mjs board.json out.psim [128|1024 banks.bin]')
const machine = process.argv[6] === '--machine'
if (machine && size !== 1024) throw Error('Для --machine нужен режим 1024')
const full = process.argv[2] !== '--compact'
const p = blank(full ? 'Pentagon 1024 ZP CE V3 · узел памяти' : 'Банковая память · Z80 и 2 × AS6C4008')
function add(id, mark, x, y, connections) {
  const part = stockParts.find((item) => item.marking === mark)
  if (!part && !['ZGEN', 'V', 'SCAN', 'RGB', 'MATRIX', 'FLOPPY', 'KEMP', 'AUDIO'].includes(mark))
    throw Error(mark)
  const model = part ? binding[part.behavior.kind] : mark
  const c = {
    id,
    model,
    x,
    y,
    turn: 0,
    params:
      model === 'V'
        ? { value: 5 }
        : model === 'ZGEN'
          ? { frequency: size ? 14000000 : 3500000, resetCycles: 3 }
          : model === 'SCAN'
            ? { frameLines: 320 }
            : {},
  }
  if (part) Object.assign(c, { part, offsets: offsets(part) })
  else if (['V', 'ZGEN', 'RGB', 'AUDIO'].includes(mark)) c.lab = true
  p.components.push(c)
  for (const point of pinPositions(c, p)) {
    const role = point.key.split('.')[1]
    const text = Array.isArray(connections) ? connections[part.behavior.ports[role] - 1] : connections[role]
    if (text) p.labels.push({ id: 'L' + p.labels.length, at: point.key, x: point.x, y: point.y, text })
  }
  return c
}
const power = { vcc: 'VCC', gnd: 'GND' }
const fixed = { ...power, clk: 'CLK', reset: 'RESET', int: 'VCC', wait: 'VCC', busreq: 'VCC', nmi: 'VCC' }
const bus = (key, n) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [key + i, key.toUpperCase() + i]))
const videoLines = [1, 2, 3, 4, 5, 9, 10, 11, 14, 15, 16, 17, 18].map((n) => 'B' + n)
const common = { ...power, ...bus('d', 8), ...bus('a', 14), oe: 'RD' }
let rom
if (full) {
  const table = JSON.parse(readFileSync(process.argv[2]))
  // Default CPU phase fixture, no display, expansion cards or DOS paging. The generator provides
  // a falling strobe at the end of the data phase. Series links are ideal connections.
  const levels = {
    'F3.5': 'CLK',
    'RES/': 'RESET',
    'INT/': 'VCC',
    'NMI/': 'VCC',
    'WAIT/': 'VCC',
    'BUSRQ/': 'VCC',
    CPU: 'VCC',
    DIS: 'GND',
    RAS: 'CLK',
    DD82_13: 'RESET',
    'DOSEN/': 'VCC',
    CSROMCE: 'GND',
    DD50_11: 'DD51_1',
    C13: 'DD51_2',
    A16: 'GND',
    A17: 'GND',
    A18: 'GND',
    DD8_1: 'VCC',
  }
  if (size)
    Object.assign(levels, {
      'INT/': 'INT/',
      CPU: 'CPU',
      DIS: 'DIS',
      DD82_13: size === 128 ? 'GND' : 'RESET',
      DD100_6: 'VCC',
      ...bus('KD', 5),
    })
  const rows = [
    [13, 36, 25, 28],
    [62, 22, 61, 21, 39],
    [16, 17, 18, 19],
    [63, 64, 65, 82, 83, 84],
    [97, 105, 24, 29, 30],
    [1, 33, 49, 50, 51, 85],
  ]
  if (size) rows.push([44, 43])
  if (machine) {
    Object.assign(levels, machineLevels)
    rows.push([75, 76, 77, 88, 89, 90], [91, 98, 106, 104, 32, 20], [110, 111])
  }
  const drives = new Set()
  for (const num of rows.flat()) {
    const source = table['DD' + num]
    const part = stockParts.find((s) => source.value.split('(')[0] === s.marking)
    if (!part || source.pins.length !== part.package.pins.length) throw Error('DD' + num)
    for (const pin of part.package.pins)
      if (['output', 'tristate', 'io'].includes(pin.direction)) drives.add(source.pins[pin.number - 1])
  }
  for (const [row, nums] of rows.entries()) {
    for (const [column, num] of nums.entries()) {
      const id = 'DD' + num,
        source = table[id],
        mark = source.value.split('(')[0]
      const pins = source.pins.map((key, i) => {
        if (machine) {
          // CLK on DD76.1 is the FDD clock circuit, separate from CPU CLK.
          if (num === 76 && [1, 2, 4, 5].includes(i)) return i < 3 ? 'GND' : ''
          if (num === 20 && i === 10) return 'GND'
          if (num === 85 && i === 7) return ''
          if (num === 90 && [0, 16, 17, 24, 32].includes(i)) return ''
          if (num === 110 || num === 111) {
            if (i === 25) return 'VCC'
            if ((i >= 5 && i <= 20) || i === 38 || i === 1 || i === 4) return ''
          }
        }
        if (size) {
          // The functional raster supplies B18 and /INT in place of DD51.8 and DD51.10.
          if (num === 51 && i === 7) return ''
          if (num === 84 && i === 4) return 'DIS'
          if (num === 84 && i === 5) return 'CPU'
          if (num === 43 && i === 8) return '4DD8'
          if (videoLines.includes(key) && num >= 16 && num <= 19) return key
        }
        if ((num === 1 && i === 7) || (num === 51 && i === 9)) return ''
        if (!key)
          return stockParts.find((s) => s.marking === mark).package.pins[i].direction === 'input' ? 'GND' : ''
        return levels[key] ?? (drives.has(key) || key === 'VCC' ? key : 'GND')
      })
      const c = add(id, mark, (column - 2) * 680, row === 0 ? -800 : -140 + (row - 1) * 580, pins)
      if (c.model === 'NAND4')
        c.offsets = [
          { x: -160, y: -80 },
          { x: 160, y: -80 },
          { x: -160, y: 80 },
          { x: 160, y: 80 },
          { x: 0, y: 220 },
        ]
      if (num === 36) rom = c
    }
  }
  if (!machine) rom.imageOffset = 32768
  add('ZGEN1', 'ZGEN', 1240, -940, { clk: size ? 'MASTER' : 'CLK', reset: 'RESET' })
  if (size) {
    p.title = 'Pentagon ZP CE V3 · ' + size + ' КиБ'
    // The test divider supplies CPU CLK, RAS and PCLK. DD8.4 strobes the border latch.
    add('DD2', 'К555ИЕ5', 0, machine ? 4500 : 2760, {
      ...power,
      cka: 'MASTER',
      ckb: 'PCLK',
      q0: 'PCLK',
      q1: 'CLK',
      ...(machine ? { q2: 'F1.75' } : {}),
      r1: 'GND',
      r2: 'GND',
    })
    add('DD8', 'К555ЛЕ1', 680, machine ? 4500 : 2760, {
      ...power,
      a2: 'DD51_12',
      b2: 'WR/',
      y2: '4DD8',
      a1: 'GND',
      b1: 'GND',
      a3: 'GND',
      b3: 'GND',
      a4: 'GND',
      b4: 'GND',
    })
    const bottom = machine ? 5080 : 3340
    const rgb = { pclk: 'PCLK', hs: 'HS', vs: 'VS', r: 'R', g: 'G', b: 'B', i: 'I' }
    add('SCAN1', 'SCAN', 0, bottom, {
      ...power,
      ...rgb,
      reset: 'RESET',
      int: 'INT/',
      sel: 'DIS',
      border0: 'K9',
      border1: 'K10',
      border2: 'K11',
      ...Object.fromEntries(videoLines.map((name, i) => ['v' + i, name])),
      ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['d' + i, 'Q' + i])),
    })
    add('RGB1', 'RGB', 680, bottom, rgb)
    add('MATRIX1', 'MATRIX', -1000, bottom, {
      ...bus('kd', 5),
      ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['ka' + i, 'A' + (8 + i)])),
    })
  }
  if (machine) peripherals(add, power)
  add('V1', 'V', 1240, -700, { p: 'VCC', n: 'GND' })
  p.view = machine
    ? { x: 0, y: 4990, zoom: 0.39 }
    : size
      ? { x: 0, y: 3000, zoom: 0.38 }
      : { x: 0, y: -560, zoom: 0.39 }
} else {
  // A separate minimal, direct-address circuit for manual assembly.
  add('CPU1', 'Z84C0008PEG', -1040, 0, {
    ...fixed,
    ...bus('a', 16),
    ...bus('d', 8),
    rd: 'RD',
    wr: 'WR',
    iorq: 'IORQ',
    mreq: 'MREQ',
  })
  add('DD1', 'SN74HCT138N', -480, -240, {
    ...power,
    a: 'A14',
    b: 'A15',
    c: 'P5',
    g1: 'VCC',
    g2a: 'MREQ',
    g2b: 'GND',
    y0: 'ROM0',
    y4: 'ROM1',
    y3: 'CS0',
    y7: 'CS1',
  })
  add('DD2', 'К555ЛИ1', -480, 220, {
    ...power,
    a1: 'ROM0',
    b1: 'ROM1',
    y1: 'ROMCS',
    a2: 'GND',
    b2: 'GND',
    a3: 'GND',
    b3: 'GND',
    a4: 'GND',
    b4: 'GND',
  })
  add('DD3', 'К555ЛЕ1', 0, 220, {
    ...power,
    a1: 'IORQ',
    b1: 'WR',
    y1: 'LOAD',
    a2: 'GND',
    b2: 'GND',
    a3: 'GND',
    b3: 'GND',
    a4: 'GND',
    b4: 'GND',
  })
  add('DD4', 'К555ТМ9', 480, 220, {
    ...power,
    ...bus('d', 6),
    clk: 'LOAD',
    clr: 'RESET',
    q0: 'P0',
    q1: 'P1',
    q2: 'P2',
    q3: 'P3',
    q4: 'P4',
    q5: 'P5',
  })
  rom = add('ROM1', 'MX29F004T', 0, -240, {
    ...common,
    cs: 'ROMCS',
    we: 'VCC',
    a14: 'GND',
    a15: 'GND',
    a16: 'GND',
    a17: 'GND',
    a18: 'GND',
  })
  for (const i of [0, 1])
    add('RAM' + (i + 1), 'AS6C4008-55PCN', 600 + i * 540, -240, {
      ...common,
      cs: 'CS' + i,
      we: 'WR',
      a14: 'P0',
      a15: 'P1',
      a16: 'P2',
      a17: 'P3',
      a18: 'P4',
    })
  add('ZGEN1', 'ZGEN', 1040, 160, { clk: 'CLK', reset: 'RESET' })
  add('V1', 'V', 1040, 340, { p: 'VCC', n: 'GND' })
  p.view = { x: 0, y: -60, zoom: 0.42 }
}
// Original, stack-free probe. OUT to select a bank, write distinct signatures, then
// read them back in reverse. On error HALT with A = actual byte, otherwise A = A5.
const bytes = [0xf3, 0x01, 0xfd, 0x7f]
function select(i) {
  bytes.push(0x3e, full ? (i & 7) | ((i & 56) << 2) : i, 0xed, 0x79)
}
for (let i = 0; i < 64; i++) {
  select(i)
  bytes.push(0x3e, 0x40 + i, 0x32, 0, 0xc0)
}
for (let i = 63; i >= 0; i--) {
  select(i)
  bytes.push(0x3a, 0, 0xc0, 0xfe, 0x40 + i, 0x28, 1, 0x76)
}
select(63)
bytes.push(0x3e, 0xa5, 0x76)
const image = size ? readFileSync(process.argv[5]) : Uint8Array.from(bytes)
if (machine) {
  if (image.length !== 65536) throw Error('Ожидается machine.bin на 64 КиБ')
} else if (size) {
  if (image.length !== 0x4080 || image[4] !== 64) throw Error('Ожидается banks.bin из tests/z80/banks.asm')
  image[4] = size / 16
}
const file = await binaryROM(
  new File(
    [image],
    machine ? 'machine.bin' : size ? 'banks.bin' : full ? 'pages-7ffd.bin' : 'pages-linear.bin',
  ),
)
file.license = 'GPL-3.0-or-later'
file.source = machine
  ? 'Полдень-СИМ · tests/z80/machine.asm'
  : size
    ? 'Полдень-СИМ · tests/z80/banks.asm'
    : 'Полдень · эксперименты · assemble.mjs'
p.resources.push(file)
rom.firmware = file.id
p.passport = {
  description: full
    ? 'Узел памяти по таблицам UR4QBP, V3. Только фаза процессора. Сигнал CLK используется как лабораторный строб RAS.'
    : 'Окно C000–FFFF, два корпуса по 512 КиБ. Упрощённое управление по любой команде OUT. Окна 4000–BFFF свободны.',
  assembly: 'Питание 5 В. Адреса и данные соединены по меткам. Выберите корпус и откройте «Метки выводов…».',
  startup:
    'Включите питание. Прошивка записывает и читает 64 страницы. На HALT старший байт AF должен быть A5. Для повтора нажмите сброс.',
  operation: 'Введите C000 в поле памяти. Ожидается 7F. На паузе доступны шаг, такт и точка останова.',
  verification: full
    ? 'Замените S512 на GND у DD28.1 и запустите заново. Для своего тестового ПЗУ выберите DD36, смещение 32768 байт.'
    : 'Для проверки ошибки подключите A18 RAM2 к GND. При несовпадении программа останавливается с прочитанным значением в A.',
}
if (size)
  p.passport = {
    description:
      'Контур памяти V3, XP9 ' +
      (size === 128 ? 'замкнута' : 'разомкнута') +
      '. Развёртка и тактирование функциональные. Кассетный вход зафиксирован в 1.',
    assembly:
      'Выборка из общей SRAM через DD16…DD19. D3 регистра DD62 подаётся на DD17, D4 на Flash DD36. Клавиатура через DD44.',
    startup:
      'Включите питание и введите 8000 в отладчике. Программа переключает ПЗУ, проверяет начальную страницу и ' +
      size / 16 +
      ' банков.',
    operation: 'Удерживайте Z для смены экрана. Нажмите X для проверки блокировки, затем выполните сброс.',
    verification:
      'A5 — успех, EE — ошибка. Далее счётчик кадров, клавиши, 5A от второй страницы ПЗУ и число банков. После X по 8005h ожидается ' +
      (size === 128 ? '40h. Блокировка держится до сброса.' : '41h. Запись разрешена.'),
  }
if (machine) {
  p.title = 'Pentagon 1024 ZP CE V3 · диагностика'
  p.passport = machinePassport
}
writeFileSync(process.argv[3], serialize(p))
