import {
  ttlOrders,
  type TTL,
  pinDirection,
  validatePart,
  type Part,
  type Behavior,
  type Contact,
  type Section,
} from './part'

function stock(
  marking: string,
  manufacturer: string,
  purpose: string,
  source: string,
  kind: Behavior,
  order: string,
  ratings: Part['ratings'],
  pkg: string,
  aliases: Record<string, string> = {},
): Part {
  const keys = order.split(' ')
  const ports = Object.fromEntries(keys.map((key, i) => [key, i + 1]))
  const gate = kind === 'nand2x4'
  const pins: Contact[] = keys.map((key, i) => {
    const label =
      key === 'cs'
        ? '/CE'
        : key === 'oe' || key === 'we'
          ? '/' + key.toUpperCase()
          : gate && key.length === 2
            ? key[1] + key[0].toUpperCase()
            : key.toUpperCase()
    const activeLow =
      kind === 'z80cpu'
        ? [
            'int',
            'nmi',
            'halt',
            'mreq',
            'iorq',
            'rd',
            'wr',
            'busack',
            'wait',
            'busreq',
            'reset',
            'm1',
            'rfsh',
          ].includes(key)
        : (kind === 'decoder138' && (key.startsWith('y') || key.startsWith('g2'))) ||
          /^(pre|clr|nq|oe[12])/.test(key)
    return {
      number: i + 1,
      label: aliases[key] ?? (activeLow ? '/' : '') + label,
      direction: pinDirection(kind, key)!,
    }
  })
  const half = keys.length / 2,
    width = kind === 'z80cpu' ? 160 : 120
  const caption =
    kind === 'z80cpu'
      ? 'Z80'
      : kind === 'decoder138'
        ? '3 → 8'
        : kind.endsWith('512x8')
          ? '512K × 8'
          : Object.hasOwn(ttlOrders, kind)
            ? ''
            : '32K × 8'
  const sections: Section[] = gate
    ? [1, 2, 3, 4].map((i) => ({
        name: String(i),
        pins: [
          { number: ports['a' + i], x: -80, y: -20 },
          { number: ports['b' + i], x: -80, y: 20 },
          { number: ports['y' + i], x: 80, y: 0 },
        ],
        graphics: [
          { type: 'rect', x: -60, y: -40, x2: 60, y2: 40 },
          { type: 'text', x: 0, y: 0, text: '&' },
          { type: 'circle', x: 60, y: 0, x2: 70, y2: 0 },
        ],
      }))
    : [
        {
          name: '1',
          pins: pins.map(({ number }) => ({
            number,
            x: number <= half ? -width : width,
            y: ((number <= half ? number : keys.length + 1 - number) - half / 2) * 20,
          })),
          graphics: [
            { type: 'rect', x: 20 - width, y: -half * 10, x2: width - 20, y2: half * 10 + 20 },
            ...(caption ? [{ type: 'text' as const, text: caption, x: 0, y: 0 }] : []),
          ],
        },
      ]
  if (gate)
    sections.push({
      name: 'P',
      pins: [
        { number: 14, x: -80, y: 0 },
        { number: 7, x: 80, y: 0 },
      ],
      graphics: [{ type: 'rect', x: -60, y: -20, x2: 60, y2: 20 }],
    })
  return validatePart({
    format: 'polden.part/1',
    marking,
    manufacturer,
    purpose,
    source,
    license: 'GPL-3.0-or-later · описание Полдня',
    revision: kind.endsWith('32x8') ? '2' : '1',
    package: { name: pkg, pins },
    sections,
    ratings,
    behavior: { kind, ports },
  })
}

const ram = 'a14 a12 a7 a6 a5 a4 a3 a2 a1 a0 d0 d1 d2 gnd d3 d4 d5 d6 d7 cs a10 oe a11 a9 a8 a13 we vcc'
const decoder = 'a b c g2a g2b g1 y7 gnd y6 y5 y4 y3 y2 y1 y0 vcc'
const nand = 'a1 b1 y1 a2 b2 y2 gnd y3 a3 b3 y4 a4 b4 vcc'
const supply = { minV: 4.5, maxV: 5.5 }
const sheet = 'Pentagon 1024 ZP CE V3 · UR4QBP · листы 1–3, BOM и iBOM · функции и номера выводов'
const nominal = {
  minV: 5,
  maxV: 5,
  conditions: 'Функциональная проверка только при 5 В. Диапазон питания и задержки не проверены.',
}
const ttl: [TTL, string, string, string][] = [
  ['and2x4', 'К555ЛИ1', 'SN74LS08', '4 × 2И'],
  ['or2x4', 'К555ЛЛ1', 'SN74LS32', '4 × 2ИЛИ'],
  ['nor2x4', 'К555ЛЕ1', 'SN74LS02', '4 × 2ИЛИ-НЕ'],
  ['inv6', 'К555ЛН1', 'SN74LS04', '6 инверторов'],
  ['mux257', 'К555КП11', 'SN74LS257B', 'Мультиплексор 4 × 2:1, выход Z'],
  ['buffer244', 'К555АП5', 'SN74LS244', 'Шинный буфер 2 × 4, выход Z'],
  ['dff74', 'К555ТМ2', 'SN74LS74A', 'Два D-триггера с установкой и сбросом'],
  ['reg174', 'К555ТМ9', 'SN74LS174', 'Регистр 6 D со сбросом'],
  ['reg374', 'К555ИР23', 'SN74LS374', 'Регистр 8 D, выход Z'],
]
const cpuOrder =
  'a11 a12 a13 a14 a15 clk d4 d3 d5 d6 vcc d2 d7 d0 d1 int nmi halt mreq iorq rd wr busack wait busreq reset m1 rfsh gnd a0 a1 a2 a3 a4 a5 a6 a7 a8 a9 a10'
export const stockParts = [
  stock(
    'AT27C256R-45PU',
    'Microchip',
    'ПЗУ · OTP EPROM · 32К × 8',
    'https://ww1.microchip.com/downloads/aemdocuments/documents/mpd/productdocuments/datasheets/at27c256r-256-kbit-%2832kx8%29-one-time-programmable-read-only-memory-20006674a.pdf',
    'eprom32x8',
    ram.replace('a14', 'vpp').replace('we', 'a14'),
    {
      ...supply,
      accessNs: 45,
      selectNs: 45,
      enableNs: 20,
      conditions: 'Чтение · tACC max, /CE и /OE = 0, CL = 30 пФ',
    },
    'PDIP-28',
  ),
  stock(
    'AT28C256-15PU',
    'Microchip / Atmel',
    'ПЗУ · EEPROM · 32К × 8',
    'https://ww1.microchip.com/downloads/en/DeviceDoc/doc0006.pdf',
    'eeprom32x8',
    ram,
    {
      ...supply,
      accessNs: 150,
      selectNs: 150,
      enableNs: 70,
      conditions: 'Чтение · tACC max, /CE и /OE = 0, /WE = 1',
    },
    'PDIP-28',
  ),
  stock(
    'AS6C62256-55PCN',
    'Alliance Memory',
    'ОЗУ · SRAM · 32К × 8',
    'https://www.alliancememory.com/wp-content/uploads/AS6C62256-23-March-2016-rev1.2.pdf',
    'sram32x8',
    ram,
    {
      minV: 2.7,
      maxV: 5.5,
      accessNs: 55,
      selectNs: 55,
      enableNs: 30,
      conditions: 'Чтение · время доступа по адресу, коммерческое исполнение',
    },
    'PDIP-28',
  ),
  stock(
    'КР1533ЛА3',
    'Не указан',
    'Логика · 4 × 2И-НЕ · NAND · серия 1533',
    'https://doc.platan.ru/pdf/datasheets/russia/KR1533LA3.pdf',
    'nand2x4',
    nand,
    {
      ...supply,
      riseNs: 12,
      fallNs: 8,
      highOutV: 2.5,
      lowOutV: 0.5,
      inputMa: 0.2,
      conditions: 'Включение / выключение, максимумы · ток входа по модулю для 0',
    },
    '201.14-1',
  ),
  stock(
    'SN74ALS00AN',
    'Texas Instruments',
    'Логика · 4 × 2И-НЕ · NAND · ALS',
    'https://www.ti.com/lit/ds/symlink/sn74als00a.pdf',
    'nand2x4',
    nand,
    { ...supply, riseNs: 11, fallNs: 8, conditions: 'tPLH / tPHL max · CL = 50 пФ, RL = 500 Ом' },
    'PDIP-14',
  ),

  stock(
    'Z84C0008PEG',
    'Zilog',
    'Процессор Z80 · CMOS · 8 МГц',
    'https://www.sm0vpo.com/_pdf/Z/Z84C00_Z80-CPU_zilog.pdf',
    'z80cpu',
    cpuOrder,
    {
      ...supply,
      maxHz: 8000000,
      addressNs: 80,
      mreqNs: 60,
      readNs: 70,
      setupNs: 30,
      lowInV: 0.8,
      highInV: 2.2,
      lowOutV: 0.4,
      highOutV: 2.4,
      conditions: 'Z84C0008 · PS017801-0602 · CLK 125 нс мин. · AC №6, 8, 13, 15 · обычные входы, кроме CLK',
    },
    'PDIP-40',
  ),
  stock(
    'SN74HCT138N',
    'Texas Instruments',
    'Дешифратор 3 → 8 · инверсные выходы · HCT',
    'https://www.ti.com/lit/ds/symlink/sn74hct138.pdf',
    'decoder138',
    decoder,
    {
      ...supply,
      selectNs: 45,
      enableNs: 42,
      lowInV: 0.8,
      highInV: 2,
      lowOutV: 0.33,
      highOutV: 3.84,
      outputMa: 4,
      inputMa: 0.001,
      conditions: 'SCLS171F · 4,5 В · CL = 50 пФ · максимумы A/B/C → Y и G → Y · выход при 4 мА',
    },
    'PDIP-16',
  ),
  stock(
    'КР1533ИД7',
    'Не указан',
    'Дешифратор 3 → 8 · инверсные выходы · серия 1533',
    'https://static.chipdip.ru/lib/021/DOC001021140.pdf',
    'decoder138',
    decoder,
    {
      ...supply,
      selectNs: 28,
      enableNs: 27,
      lowOutV: 0.4,
      highOutV: 2.5,
      inputMa: 0.2,
      conditions:
        'Максимум из двух направлений переключения · №1–3 → выход и №4–6 → выход · модуль тока входа при 0',
    },
    '238.16-1',
    { a: 'D1', b: 'D2', c: 'D4', g2a: '/C2', g2b: '/C3', g1: 'C1' },
  ),
  stock(
    'К155ЛА3',
    'Не указан',
    'Логика · 4 × 2И-НЕ · NAND · серия 155',
    'https://doc.platan.ru/pdf/datasheets/russia/K155LA3.pdf',
    'nand2x4',
    nand,
    {
      minV: 4.75,
      maxV: 5.25,
      riseNs: 22,
      fallNs: 15,
      lowOutV: 0.4,
      highOutV: 2.4,
      inputMa: 1.6,
      powerMw: 19.7,
      conditions:
        'Задержки выключения / включения, максимумы · модуль тока входа при 0 · статическая мощность на один элемент',
    },
    '201.14-1',
  ),
  stock(
    'К555ЛА3',
    'Не указан',
    'Логика · 4 × 2И-НЕ · NAND · серия 555',
    'https://www.kontest.ru/datasheet/unkn0wn/k555la3.pdf',
    'nand2x4',
    nand,
    {
      minV: 4.75,
      maxV: 5.25,
      riseNs: 20,
      fallNs: 20,
      highOutV: 2.7,
      lowOutV: 0.5,
      inputMa: 0.36,
      conditions:
        'Паспорт, таблица 2 · 5 В, нагрузка 2 кОм, 15 пФ · максимумы задержек. Ток входа при 0 по модулю.',
    },
    'DIP-14',
  ),
  ...ttl.flatMap(([kind, domestic, foreign, purpose]) => {
    const order = ttlOrders[kind],
      n = order.split(' ').length
    return [
      stock(domestic, 'Не указан', purpose, sheet, kind, order, nominal, 'DIP-' + n),
      stock(
        foreign + 'N',
        'Texas Instruments',
        purpose,
        'https://www.ti.com/product/' + foreign,
        kind,
        order,
        {
          minV: 4.75,
          maxV: 5.25,
          conditions: 'Коммерческая серия LS · логические уровни без расчёта задержек',
        },
        'PDIP-' + n,
      ),
    ]
  }),
  stock('К555ИД7', 'Не указан', 'Дешифратор 3 → 8', sheet, 'decoder138', decoder, nominal, 'DIP-16'),
  stock(
    'КР1858ВМ1',
    'Не указан',
    'Процессор Z80 · функциональная модель',
    sheet,
    'z80cpu',
    cpuOrder,
    nominal,
    'DIP-40',
  ),
  stock(
    'AS6C4008-55PCN',
    'Alliance Memory',
    'ОЗУ · SRAM · 512К × 8',
    'https://www.alliancememory.com/wp-content/uploads/pdf/AS6C4008.pdf',
    'sram512x8',
    'a18 a16 a14 a12 a7 a6 a5 a4 a3 a2 a1 a0 d0 d1 d2 gnd d3 d4 d5 d6 d7 cs a10 oe a11 a9 a8 a13 we a17 a15 vcc',
    {
      minV: 2.7,
      maxV: 5.5,
      accessNs: 55,
      selectNs: 55,
      enableNs: 30,
      conditions: 'Чтение · -55PCN · адрес / CE / OE, без расчёта задержек внешней логики',
    },
    'PDIP-32',
  ),
  stock(
    'MX29F004T',
    'Macronix',
    'ПЗУ · Flash · 512К × 8 · чтение',
    sheet,
    'flash512x8',
    'a18 a16 a15 a12 a7 a6 a5 a4 a3 a2 a1 a0 d0 d1 d2 gnd d3 d4 d5 d6 d7 cs a10 oe a11 a9 a8 a13 a14 a17 we vcc',
    nominal,
    'DIP-32',
  ),
  discrete(
    '1N4148',
    'Vishay',
    'Диод · импульсный',
    'DO-35',
    'https://www.vishay.com/docs/81857/1n4148.pdf',
    'diode',
    { Is: 4e-9, N: 1.9 },
    'Оценка прямой ветви · 10 мА, VF ≤ 1 В при 25 °C · K отмечен полосой, номера условные',
    [
      [80, 0],
      [-80, 0],
    ],
    'k a',
    [
      [-80, 0, -20, 0],
      [-20, -20, -20, 20],
      [-20, -20, 20, 0],
      [-20, 20, 20, 0],
      [20, -20, 20, 20],
      [20, 0, 80, 0],
    ],
  ),
  discrete(
    'BC547',
    'onsemi',
    'Транзистор NPN',
    'TO-92',
    'https://www.onsemi.com/pdf/datasheet/bc550-d.pdf',
    'npn',
    { Is: 1.6e-14, Bf: 200 },
    'Оценка активного режима · VCE 5 В, IC 2 мА, VBE 580–700 мВ при 25 °C',
    [
      [80, -40],
      [-80, 0],
      [80, 40],
    ],
    'c b e',
    [
      [-80, 0, -20, 0],
      [-20, -30, -20, 30],
      [-20, -10, 20, -40],
      [20, -40, 80, -40],
      [-20, 10, 20, 40],
      [20, 40, 80, 40],
      [20, 40, 0, 40],
      [20, 40, 10, 20],
    ],
  ),
  discrete(
    'SCR · учебный',
    'Полдень',
    'Тринистор · управляемый тиристор · двухтранзисторная модель',
    'Условный A,K,G',
    'https://m.littelfuse.com/~/media/electronics/application_notes/switching_thyristors/littelfuse_thyristor_fundamental_characteristics_of_thyristors_application_note.pdf.pdf',
    'scr',
    { Is: 1e-14, Bf: 20, Rg: 1000, Rb: 1000 },
    'Принцип работы по AN1001. Числа для учебного стенда, без привязки к серийному прибору.',
    [
      [-80, 0],
      [80, 0],
      [-80, 60],
    ],
    'a k g',
    [
      [-80, 0, -20, 0],
      [-20, -20, -20, 20],
      [-20, -20, 20, 0],
      [-20, 20, 20, 0],
      [20, -20, 20, 20],
      [20, 0, 80, 0],
      [20, 10, -30, 60],
      [-30, 60, -80, 60],
    ],
  ),
]
function discrete(
  marking: string,
  manufacturer: string,
  purpose: string,
  name: string,
  source: string,
  kind: Behavior,
  parameters: Part['behavior']['parameters'],
  conditions: string,
  positions: number[][],
  order: string,
  lines: number[][],
): Part {
  const keys = order.split(' ')
  return validatePart({
    format: 'polden.part/1',
    marking,
    manufacturer,
    revision: '1',
    purpose,
    license: 'GPL-3.0-or-later · описание Полдня',
    source,
    package: {
      name,
      pins: keys.map((label, i) => ({ number: i + 1, label: label.toUpperCase(), direction: 'passive' })),
    },
    sections: [
      {
        name: '1',
        pins: positions.map(([x, y], i) => ({ number: i + 1, x, y })),
        graphics: lines.map(([x, y, x2, y2]) => ({ type: 'line', x, y, x2, y2 })),
      },
    ],
    ratings: { conditions: conditions + ' Коэффициенты модели подобраны для расчёта.' },
    behavior: { kind, ports: Object.fromEntries(keys.map((key, i) => [key, i + 1])), parameters },
  })
}
