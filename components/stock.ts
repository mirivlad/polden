import {
  roles,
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
        : (kind === 'decoder155' && (key.startsWith('y') || ['g1', 'g2', 'c2'].includes(key))) ||
          (kind === 'decoder138' && (key.startsWith('y') || key.startsWith('g2'))) ||
          (kind === 'mux153' && key.startsWith('g')) ||
          (!(kind === 'buffer241' && key === 'oe2') && /^(pre|clr|nq|oe[12]|load|co$|bo$)/.test(key))
    return {
      number: i + 1,
      label: key.startsWith('nc') ? 'NC' : (aliases[key] ?? (activeLow ? '/' : '') + label),
      direction: pinDirection(kind, key)!,
    }
  })
  const half = keys.length / 2,
    width = keys.length === 40 ? 160 : 120
  const caption =
    kind === 'z80cpu'
      ? 'Z80'
      : kind === 'fd1793' || kind === 'mb8877'
        ? 'FDC'
        : kind === 'ym2149'
          ? 'SSG'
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
    revision:
      marking === 'AS6C62256-55PCN'
        ? '3'
        : kind === 'sram512x8' ||
            kind.endsWith('32x8') ||
            Object.hasOwn(ttlOrders, kind) ||
            marking === 'К555ИД7'
          ? '2'
          : '1',
    package: { name: pkg, pins },
    sections,
    ratings,
    behavior: { kind, ports },
  })
}

const ram = 'a14 a12 a7 a6 a5 a4 a3 a2 a1 a0 d0 d1 d2 gnd d3 d4 d5 d6 d7 cs a10 oe a11 a9 a8 a13 we vcc'
const ram512 =
  'a18 a16 a14 a12 a7 a6 a5 a4 a3 a2 a1 a0 d0 d1 d2 gnd d3 d4 d5 d6 d7 cs a10 oe a11 a9 a8 a13 we a17 a15 vcc'
const smallTsop = 'oe a11 a9 a8 a13 we vcc a14 a12 a7 a6 a5 a4 a3 a2 a1 a0 d0 d1 d2 gnd d3 d4 d5 d6 d7 cs a10'
const largeTsop =
  'a11 a9 a8 a13 we a17 a15 vcc a18 a16 a14 a12 a7 a6 a5 a4 a3 a2 a1 a0 d0 d1 d2 gnd d3 d4 d5 d6 d7 cs a10 oe'
const decoder = 'a b c g2a g2b g1 y7 gnd y6 y5 y4 y3 y2 y1 y0 vcc'
const nand = 'a1 b1 y1 a2 b2 y2 gnd y3 a3 b3 y4 a4 b4 vcc'
const supply = { minV: 4.5, maxV: 5.5 }
const sheet = 'Pentagon 1024 ZP CE V3 · UR4QBP · листы 1–3, BOM и iBOM · функции и номера выводов'
const nominal = {
  minV: 5,
  maxV: 5,
  conditions: 'Функциональная проверка только при 5 В. Диапазон питания и задержки не проверены.',
}
// Maximum propagation delays (ns) for the stated path. No inference between families.
const purpose: Record<TTL, string> = {
  and2x4: '4 × 2И',
  or2x4: '4 × 2ИЛИ',
  nor2x4: '4 × 2ИЛИ-НЕ',
  inv6: '6 инверторов',
  xor2x4: '4 × исключающее ИЛИ (XOR)',
  and3x3: '3 × 3И',
  nand8: '8И-НЕ',
  mux153: 'Мультиплексор 2 × 4:1',
  mux257: 'Мультиплексор 4 × 2:1, выход Z',
  buffer240: 'Инвертирующий шинный буфер 2 × 4, выход Z',
  buffer241: 'Шинный буфер 2 × 4, разрешение /OE1 и OE2',
  decoder155: 'Два дешифратора 2 → 4, общие адресные входы',
  buffer367: 'Шинный буфер 4 + 2, выход Z',
  buffer244: 'Шинный буфер 2 × 4, выход Z',
  dff74: 'Два D-триггера с установкой и сбросом',
  reg175: 'Регистр 4 D с инверсными выходами',
  reg174: 'Регистр 6 D со сбросом',
  reg374: 'Регистр 8 D, выход Z',
  count93: 'Счётчик-делитель на 2 и 8, по спаду',
  count193: 'Счётчик реверсивный 4 бита, раздельные входы +1 и −1',
  count161: 'Счётчик синхронный 4 бита, асинхронный сброс',
}
const ls: [TTL, string, number, number, string, number?][] = [
  ['and2x4', '08', 15, 20, 'A/B → Y'],
  ['or2x4', '32', 22, 22, 'A/B → Y'],
  ['nor2x4', '02', 15, 15, 'A/B → Y'],
  ['inv6', '04', 15, 15, 'A → Y'],
  ['xor2x4', '86A', 30, 22, 'A/B → Y, максимум по уровням второго входа'],
  ['and3x3', '11', 15, 20, 'A/B/C → Y'],
  ['nand8', '30', 15, 20, 'вход → Y'],
  ['mux153', '153', 29, 38, 'выбор → Y'],
  ['mux257', '257B', 21, 24, 'выбор → Y'],
  ['buffer240', '240', 14, 18, 'A → Y'],
  ['buffer241', '241', 18, 18, 'A → Y'],
  ['decoder155', '155A', 26, 30, 'A/B → Y, три уровня логики'],
  ['buffer367', '367A', 16, 22, 'A → Y'],
  ['buffer244', '244', 18, 18, 'A → Y'],
  ['dff74', '74A', 25, 40, 'CLK → Q', 25],
  ['reg174', '174', 30, 30, 'CLK → Q', 30],
  ['reg175', '175', 25, 25, 'CLK → Q', 30],
  ['reg374', '374', 28, 28, 'CLK → Q', 35],
  ['count93', '93', 70, 70, 'CKA → Q3 при Q0 → CKB, CKB отдельно до 16 МГц', 32],
  ['count193', '193', 38, 47, 'UP/DOWN → Q', 25],
  ['count161', '161A', 24, 27, 'CLK → Q', 25],
]
const domestic: [TTL, string, string, string, number?, number?][] = [
  ['and2x4', 'К155ЛИ1', '201.14-1', 'вход → Y', 27, 19],
  ['and2x4', 'К555ЛИ1', '201.14-1', 'вход → Y', 24, 24],
  ['or2x4', 'К155ЛЛ1', '201.14-1', 'вход → Y', 15, 22],
  ['or2x4', 'К555ЛЛ1', '201.14-1', 'вход → Y', 22, 22],
  ['nor2x4', 'К555ЛЕ1', '201.14-1', 'вход → Y', 15, 15],
  ['inv6', 'К155ЛН1', '201.14-1', 'вход → Y', 22, 15],
  ['inv6', 'К555ЛН1', '201.14-1', 'вход → Y', 20, 20],
  ['inv6', 'КР1533ЛН1', '201.14-1', 'вход → Y', 12, 12],
  ['xor2x4', 'К155ЛП5', '201.14-1', 'указана только задержка включения', undefined, 30],
  ['xor2x4', 'К555ЛП5', '201.14-1', 'максимум по обоим входам', 30, 22],
  ['xor2x4', 'КР1533ЛП5', '201.14-1', 'в источнике обе строки названы включением, задержки не заданы'],
  ['nand8', 'К555ЛА2', '201.14-1', 'вход → Y', 20, 35],
  ['and3x3', 'К555ЛИ3', '201.14-1', 'вход → Y', 15, 20],
  ['reg175', 'К555ТМ8', '238.16-1', 'CLK → Q', 30, 30],
  ['buffer240', 'К555АП3', '2140.20-1', 'D → Y', 14, 18],
  ['buffer240', 'КР1533АП3', '2140.20-8', 'D → Y, 5 В, 50 пФ, 0,5 кОм', 9, 9],
  ['decoder155', 'К555ИД4', '238.16-2', 'адрес → Y, максимум', 32, 32],
  ['buffer367', 'К155ЛП11', '238.16-2', 'функция и цоколёвка, время не задано'],
  ['buffer244', 'К555АП5', '2140.20-1', 'вход → Y', 18, 18],
  ['mux153', 'К555КП2', '238.16-2', 'выбор → Y', 29, 38],
  ['mux257', 'К555КП11', '238.16-2', 'выбор → Y', 21, 21],
  ['mux257', 'К555КП11А', '238.16-2', 'выбор → Y', 24, 24],
  ['mux153', 'К155КП2', '238.16-1', 'выбор → Y', 34, 34],
  ['mux153', 'КР1533КП2', '238.16-1', 'выбор → Y', 36, 28],
  ['buffer244', 'КР1533АП5', '140.20-8', 'вход → Y', 10, 10],
  ['dff74', 'К155ТМ2', '201.14-1', 'CLK → Q', 25, 40],
  ['dff74', 'К555ТМ2', '201.14-1', 'CLK → Q', 25, 40],
  ['dff74', 'КР1533ТМ2', '201.14-1', 'CLK → Q', 16, 18],
  ['reg175', 'КР1533ТМ8', '238.16-1', 'CLK → Q', 15, 17],
  ['reg174', 'К555ТМ9', '238.16-1', 'CLK → Q', 30, 30],
  ['reg374', 'К555ИР23', '140.20-1', 'CLK → Q', 28, 34],
  ['reg374', 'КР1533ИР23', '140.20-8', 'CLK → Q', 12, 16],
  ['count93', 'К155ИЕ5', '201.14-1', 'счётный вход C1', 135, 135],
  ['count93', 'К555ИЕ5', '201.14-1', 'вывод 14 → 11 при 12 → 1', 70, 70],
  ['count93', 'КР1533ИЕ5', '201.14-1', 'вывод 14 → 11 при 12 → 1', 70, 70],
  ['count193', 'К155ИЕ7', '238.16-2', 'счёт → Q', 38, 47],
  ['count193', 'К555ИЕ7', '238.16-2', 'вывод 5 → 3', 38, 47],
  ['count193', 'КР1533ИЕ7', '238.16-1', 'счёт → Q', 34, 30],
  ['count161', 'К555ИЕ10', '238.16-2', 'CLK → Q', 24, 27],
  ['count161', 'КР1533ИЕ10', '238.16-1', 'CLK → Q', 15, 17],
]
function passport(marking: string) {
  if (marking === 'К555АП3')
    return 'https://static.insales-cdn.com/files/1/2681/27396729/original/%D0%9A555%D0%90%D0%9F3.pdf'
  if (/^К555(ЛИ3|ТМ8|АП5|КП2|КП11А?)$/.test(marking))
    return 'https://gatchina.pw/datasheets/микросхемы/555/' + marking.slice(1).replace(/А$/, '') + '.pdf'
  const latin = marking
    .replace('КР', 'KR')
    .replace('К', 'K')
    .replace('ИЕ', 'IE')
    .replace('ЛИ', 'LI')
    .replace('ЛЛ', 'LL')
    .replace('ЛН', 'LN')
    .replace('ЛЕ', 'LE')
    .replace('ЛП', 'LP')
    .replace('ЛА', 'LA')
    .replace('ТМ', 'TM')
    .replace('ИР', 'IR')
    .replace('КП', 'KP')
    .replace('АП', 'AP')
    .replace('ИД', 'ID')
  return 'https://doc.platan.ru/pdf/datasheets/russia/' + latin + '.pdf'
}
const cpuOrder =
  'a11 a12 a13 a14 a15 clk d4 d3 d5 d6 vcc d2 d7 d0 d1 int nmi halt mreq iorq rd wr busack wait busreq reset m1 rfsh gnd a0 a1 a2 a3 a4 a5 a6 a7 a8 a9 a10'
function zilog(
  mhz: number,
  period: number,
  addressNs: number,
  mreqNs: number,
  readNs: number,
  setupNs: number,
) {
  const code = 'Z84C00' + String(mhz).padStart(2, '0')
  return stock(
    code + 'PEG',
    'Zilog',
    `Процессор Z80 · CMOS · ${mhz} МГц`,
    'https://www.sm0vpo.com/_pdf/Z/Z84C00_Z80-CPU_zilog.pdf',
    'z80cpu',
    cpuOrder,
    {
      ...supply,
      maxHz: mhz * 1e6,
      addressNs,
      mreqNs,
      readNs,
      setupNs,
      lowInV: 0.8,
      highInV: 2.2,
      lowOutV: 0.4,
      highOutV: 2.4,
      conditions: `${code} · PS017801-0602 · CLK ${period} нс мин. · AC №6, 8, 13, 15 · обычные входы, кроме CLK`,
    },
    'PDIP-40',
  )
}
function allianceRam(family: 'AS6C4008' | 'AS6C62256', suffix: string, pkg: string, order: string) {
  const large = family === 'AS6C4008'
  const temperature = suffix.endsWith('IN') ? '−40…+85 °C' : '0…+70 °C'
  return stock(
    family + '-55' + suffix,
    'Alliance Memory',
    large ? 'ОЗУ · SRAM · 512К × 8' : 'ОЗУ · SRAM · 32К × 8',
    large
      ? 'https://www.alliancememory.com/wp-content/uploads/AS6C4008.pdf'
      : 'https://www.alliancememory.com/wp-content/uploads/AS6C62256-23-March-2016-rev1.2.pdf',
    large ? 'sram512x8' : 'sram32x8',
    order,
    {
      minV: 2.7,
      maxV: 5.5,
      accessNs: 55,
      selectNs: 55,
      enableNs: 30,
      conditions:
        'Чтение · максимумы tAA, tACE, tOE · ' + temperature + ' · задержки внешней логики отдельно',
    },
    pkg,
  )
}

const controllerPins = {
  cs: '/CS',
  we: '/WE',
  re: '/RE',
  mr: '/MR',
  test: '/TEST',
  dden: '/DDEN',
  wprt: '/WPRT',
  tr00: '/TR00',
  ip: '/IP',
  wf: '/WF',
  raw: '/RAW READ',
  dir: 'DIRC',
  vdd: 'VDD +12V',
}
const controllerSource =
  'https://bitsavers.trailing-edge.com/components/westernDigital/FD179X-01_Data_Sheet_Oct1979.pdf'
// Device variants use the lead order of the specific package. The diagram and
// the simulator use c/b/e roles, independent of the order on the package.
function bipolar(
  family: 'КТ315' | 'КТ361' | 'КТ3102' | 'КТ3107',
  order: 'e c b' | 'b c e' | 'e b c',
  grades: [string, number, number | null][],
) {
  const pnp = family === 'КТ361' || family === 'КТ3107'
  const flat = order === 'e c b'
  const conditions =
    family === 'КТ315' && flat
      ? 'UКЭ = 10 В, IК = 1 мА'
      : family === 'КТ361'
        ? 'UКБ = 10 В, IК = 1 мА, 25 °C'
        : family === 'КТ315'
          ? 'UКБ = 10 В, IЭ = 1 мА'
          : 'UКБ = 5 В, IЭ = 2 мА'
  const positions: Record<string, number[]> = { c: [80, -40], b: [-80, 0], e: [80, 40] }
  const lines = [
    [-80, 0, -20, 0],
    [-20, -30, -20, 30],
    [-20, -10, 20, -40],
    [20, -40, 80, -40],
    [-20, 10, 20, 40],
    [20, 40, 80, 40],
    ...(pnp
      ? [
          [-20, 10, 0, 10],
          [-20, 10, -10, 30],
        ]
      : [
          [20, 40, 0, 40],
          [20, 40, 10, 20],
        ]),
  ]
  return grades.map(([suffix, low, high]) =>
    discrete(
      family + suffix,
      flat ? 'СССР · несколько изготовителей' : 'ИНТЕГРАЛ',
      pnp ? 'Транзистор PNP' : 'Транзистор NPN',
      flat ? 'Плоский · шаг 2,5 мм' : 'КТ-26 (TO-92)',
      'https://doc.platan.ru/pdf/datasheets/russia/KT' +
        family.slice(2) +
        '.pdf' +
        (flat && !pnp ? '#page=3' : ''),
      pnp ? 'pnp' : 'npn',
      { Is: 1e-14, Bf: high === null ? low : (low + high) / 2 },
      'h21Э ' +
        (high === null ? '≥ ' + low : low + '…' + high) +
        ' при ' +
        conditions +
        '. ' +
        (flat ? 'Нумерация условная, слева направо по рисунку в справочнике. ' : '') +
        'Bf — ' +
        (high === null ? 'нижняя граница' : 'середина интервала') +
        ', Is оценочный. Без ВЧ и пробоя.',
      order.split(' ').map((role) => positions[role]),
      order,
      lines,
    ),
  )
}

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
  ...[
    ['PCN', 'PDIP-28', ram],
    ['SCN', 'SOP-28 · 330 mil', ram],
    ['SIN', 'SOP-28 · 330 mil', ram],
    ['STCN', 'sTSOP-28 · 8 × 13,4 мм', smallTsop],
    ['STIN', 'sTSOP-28 · 8 × 13,4 мм', smallTsop],
  ].map(([suffix, pkg, order]) => allianceRam('AS6C62256', suffix, pkg, order)),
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

  // MHz, minimum T, clock to address, /MREQ, /RD, data setup (ns).
  zilog(8, 125, 80, 60, 70, 30),
  zilog(6, 162, 90, 70, 80, 30),
  zilog(10, 100, 65, 55, 65, 25),
  zilog(20, 50, 57, 40, 40, 12),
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
  ...domestic.map(([kind, marking, pkg, path, riseNs, fallNs]) =>
    stock(
      marking,
      'Не указан',
      purpose[kind],
      passport(marking),
      kind,
      ttlOrders[kind],
      {
        ...(marking.startsWith('КР1533') ? supply : { minV: 4.75, maxV: 5.25 }),
        riseNs,
        fallNs,
        conditions: 'Электрические параметры · ' + path + ' · 1 и 0 на выходе',
      },
      pkg,
    ),
  ),
  stock(
    'КР1818ВГ93',
    'Не указан',
    'Контроллер НГМД · секторный обмен',
    'Pentagon 1024 ZP CE V3 · UR4QBP, DD90 · BOM и iBOM. Команды по ' + controllerSource,
    'fd1793',
    roles.fd1793.join(' '),
    { ...nominal, conditions: 'VCC 5 В и VDD 12 В по DD90. Функциональный режим MFM 1 МГц.' },
    'DIP-40',
    controllerPins,
  ),
  stock(
    'FD1793-01',
    'Western Digital',
    'Контроллер НГМД · секторный обмен',
    controllerSource,
    'fd1793',
    roles.fd1793.join(' '),
    { minV: 4.75, maxV: 5.25, conditions: 'VDD 12 В. MFM, такт 1 МГц, без потоковой записи дорожки.' },
    'DIP-40',
    controllerPins,
  ),
  stock(
    'MB8877A',
    'Fujitsu',
    'Контроллер НГМД · секторный обмен',
    'https://map.grauw.nl/resources/disk/fujitsu_mb8876a.pdf',
    'mb8877',
    roles.mb8877.join(' '),
    { ...nominal, conditions: 'Питание 5 В. Выводы 1 и 40 NC. Функциональный режим MFM 1 МГц.' },
    'DIP-40',
    controllerPins,
  ),
  stock(
    'YM2149F',
    'Yamaha',
    'Программируемый генератор звука, 3 канала',
    'https://www.ym2149.com/ym2149.pdf · Yamaha YM2149, с. 2–10. Исполнение F по перечню Pentagon 1024 ZP CE V3, DD110 и DD111',
    'ym2149',
    'gnd nc2 outb outa nc5 iob7 iob6 iob5 iob4 iob3 iob2 iob1 iob0 ioa7 ioa6 ioa5 ioa4 ioa3 ioa2 ioa1 ioa0 clk reset a9 a8 sel bdir bc2 bc1 d7 d6 d5 d4 d3 d2 d1 d0 outc test vcc',
    {
      minV: 4.75,
      maxV: 5.25,
      maxHz: 4000000,
      conditions: 'CLOCK 1–4 МГц, до 2 МГц при SEL=1. Три прямоугольных тона с фиксированной громкостью.',
    },
    'DIP-40',
    {
      reset: '/RESET',
      a9: '/A9',
      sel: '/SEL',
      clk: 'CLOCK',
      outa: 'OUT A',
      outb: 'OUT B',
      outc: 'OUT C',
      test: 'TEST1',
      ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['d' + i, 'DA' + i])),
    },
  ),

  ...(['buffer240', 'buffer241', 'buffer244'] as const).map((kind) => {
    const delay = kind === 'buffer240' ? 7 : 9
    return stock(
      'SN74S' + kind.slice(-3) + 'N',
      'Texas Instruments',
      purpose[kind],
      'https://www.ti.com/lit/ds/symlink/sn74ls240.pdf · SNx4S24x, §6.8',
      kind,
      ttlOrders[kind],
      {
        minV: 4.75,
        maxV: 5.25,
        riseNs: delay,
        fallNs: delay,
        conditions: '5 В, 25 °C, 90 Ом, 50 пФ · A → Y · tPLH и tPHL, максимумы',
      },
      'PDIP-20',
    )
  }),
  ...ls.map(([kind, code, riseNs, fallNs, path, mhz]) => {
    const order = ttlOrders[kind]
    const load = ['mux257', 'buffer240', 'buffer241', 'buffer244', 'buffer367', 'reg374'].includes(kind)
      ? '667 Ом, 45 пФ'
      : '2 кОм, 15 пФ'
    return stock(
      'SN74LS' + code + 'N',
      'Texas Instruments',
      purpose[kind],
      'https://www.ti.com/lit/ds/symlink/sn74ls' + code.toLowerCase() + '.pdf',
      kind,
      order,
      {
        minV: 4.75,
        maxV: 5.25,
        riseNs,
        fallNs,
        maxHz: mhz && mhz * 1e6,
        conditions: '5 В, 25 °C, ' + load + ' · ' + path + ' · tPLH и tPHL, максимумы',
      },
      'PDIP-' + order.split(' ').length,
    )
  }),
  stock(
    'К555ИД7',
    'Не указан',
    'Дешифратор 3 → 8',
    passport('К555ИД7'),
    'decoder138',
    decoder,
    {
      minV: 4.75,
      maxV: 5.25,
      selectNs: 41,
      enableNs: 38,
      conditions: 'Адрес и разрешение → выход, максимумы по указанным в паспорте путям',
    },
    '238.16-2',
  ),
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
  ...[
    ['PCN', 'PDIP-32', ram512],
    ['SIN', 'SOP-32 · 450 mil', ram512],
    ['ZIN', 'TSOP-II-32 · 400 mil', ram512],
    ['TIN', 'TSOP-I-32 · 8 × 20 мм', largeTsop],
    ['STIN', 'sTSOP-32 · 8 × 13,4 мм', largeTsop],
  ].map(([suffix, pkg, order]) => allianceRam('AS6C4008', suffix, pkg, order)),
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
  ...bipolar('КТ315', 'e c b', [
    ['А', 30, 120],
    ['Б', 50, 350],
    ['В', 30, 120],
    ['Г', 50, 350],
    ['Д', 20, 90],
    ['Е', 50, 350],
    ['Ж', 30, 250],
    ['И', 30, null],
    ['Р', 150, 350],
  ]),
  ...bipolar('КТ361', 'e c b', [
    ['А', 20, 90],
    ['Б', 50, 350],
    ['В', 40, 160],
    ['Г', 50, 350],
    ['Д', 20, 90],
    ['Е', 50, 350],
  ]),
  ...bipolar('КТ315', 'b c e', [
    ['А1', 30, 120],
    ['Б1', 50, 350],
    ['В1', 30, 120],
    ['Г1', 50, 350],
    ['Д1', 20, 90],
    ['Е1', 50, 350],
    ['Ж1', 30, 250],
    ['И1', 30, null],
    ['Н1', 50, 350],
    ['Р1', 150, 350],
  ]),
  ...bipolar('КТ3102', 'e b c', [
    ['АМ', 100, 250],
    ['БМ', 200, 500],
    ['ВМ', 200, 500],
    ['ГМ', 400, 1000],
    ['ДМ', 200, 500],
    ['ЕМ', 400, 1000],
    ['ЖМ', 100, 250],
    ['ИМ', 200, 500],
    ['КМ', 200, 500],
  ]),
  ...bipolar('КТ3107', 'e b c', [
    ['А', 70, 140],
    ['Б', 120, 220],
    ['В', 70, 140],
    ['Г', 120, 220],
    ['Д', 180, 460],
    ['Е', 120, 220],
    ['Ж', 180, 460],
    ['И', 180, 460],
    ['К', 380, 800],
  ]),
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
