import { scanPins } from './scan'
import { rgbPins } from './rgb'
import type { Component } from './project'
import { memoryLines } from '../../components/part'
// Named pins remain stable when an instance moves or rotates.
export type Part = {
  name: string
  pins: string[]
  defaults: Record<string, number>
  unit: string
  symbol: string
  image?: { format: 'bin' | 'hex' | 'flash'; capacity: number }
  requiresPart?: boolean
}
export const catalog: Record<string, Part> = {
  V: {
    name: 'Источник напряжения',
    pins: ['p', 'n'],
    defaults: { value: 5 },
    unit: 'В',
    symbol: 'M-40 0H-19M19 0H40 M0 -19A19 19 0 1 1 0 19A19 19 0 1 1 0 -19 M-13 0h10m-5 -5v10M8 -5v10',
  },
  R: {
    name: 'Резистор',
    pins: ['a', 'b'],
    defaults: { value: 1000 },
    unit: 'Ом',
    symbol: 'M-40 0H-22V-9H22V9H-22V0M22 0H40',
  },
  C: {
    name: 'Конденсатор',
    pins: ['a', 'b'],
    defaults: { value: 1e-6 },
    unit: 'Ф',
    symbol: 'M-40 0H-5M-5 -16v32M5 -16v32M5 0H40',
  },
  G: { name: 'Земля', pins: ['g'], defaults: {}, unit: '', symbol: 'M0 0v15M-16 15h32M-10 21h20M-4 27h8' },
}
export function display(value: number, unit = '') {
  const [k, p] = (
    [
      [1e9, 'Г'],
      [1e6, 'М'],
      [1e3, 'к'],
      [1, ''],
      [1e-3, 'м'],
      [1e-6, 'мк'],
      [1e-9, 'н'],
      [1e-12, 'п'],
    ] as [number, string][]
  ).find(([n]) => Math.abs(value) >= n) ?? [1, '']
  return (
    Number((value / k).toPrecision(6))
      .toString()
      .replace('.', ',') +
    ' ' +
    p +
    unit
  )
}
export function number(text: string, unit: string) {
  let s = text.trim().replace(',', '.').replaceAll(' ', '')
  if (unit && s.endsWith(unit)) s = s.slice(0, -unit.length)
  const prefix: Record<string, number> = {
    Г: 1e9,
    G: 1e9,
    M: 1e6,
    М: 1e6,
    k: 1e3,
    K: 1e3,
    к: 1e3,
    m: 1e-3,
    м: 1e-3,
    мк: 1e-6,
    u: 1e-6,
    µ: 1e-6,
    μ: 1e-6,
    н: 1e-9,
    n: 1e-9,
    p: 1e-12,
    п: 1e-12,
  }
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(.*)$/.exec(s)
  return match ? Number(match[1]) * (match[2] ? prefix[match[2]] : 1) : NaN
}
Object.assign(catalog, {
  L: {
    name: 'Катушка',
    pins: ['a', 'b'],
    defaults: { value: 1e-3 },
    unit: 'Гн',
    symbol: 'M-40 0H-24a8 10 0 0 1 16 0a8 10 0 0 1 16 0a8 10 0 0 1 16 0H40',
  },
  I: {
    ...catalog.V,
    name: 'Источник тока',
    unit: 'А',
    defaults: { value: 0.001 },
    symbol: 'M-40 0H-19M19 0H40 M0 -19A19 19 0 1 1 0 19A19 19 0 1 1 0 -19 M-12 0H12L4 -7M12 0L4 7',
  },
  D: {
    name: 'Диод',
    pins: ['a', 'k'],
    defaults: {},
    unit: '',
    symbol: 'M-40 0H40M-12 -14V14L12 0ZM12 -14V14',
  },
  Q: {
    name: 'Транзистор NPN',
    pins: ['c', 'b', 'e'],
    defaults: {},
    unit: '',
    symbol: 'M-40 -20H-22L-4 -5M-40 20H-4V0M-4 -13V13M-4 6L20 20V0H40M10 19L20 20L15 11',
  },
  S: {
    name: 'Ключ',
    pins: ['a', 'b'],
    defaults: { closed: 0 },
    unit: '',
    symbol: 'M-40 0H-18L16 -16M18 0H40',
  },
  M: {
    name: 'Датчик тока',
    pins: ['p', 'n'],
    defaults: {},
    unit: '',
    symbol: 'M-40 0H-17A17 17 0 1 1 17 0H40M-17 0A17 17 0 1 0 17 0M-7 8L0 -9L7 8M-5 3H5',
  },
})
catalog.POT = {
  name: 'Потенциометр',
  pins: ['a', 'b', 'w'],
  defaults: { value: 10000, position: 50 },
  unit: 'Ом',
  symbol: 'M-40 -20H-15V-15M-40 20H-15V15M-21 -15H-9V15H-21ZM40 0H-6L2 -6M-6 0L2 6',
}
catalog.SENSOR = {
  ...catalog.V,
  name: 'Датчик напряжения',
  defaults: { value: 0, low: 0, high: 5 },
}
catalog.LED = {
  ...catalog.D,
  name: 'Светодиод',
  symbol: catalog.D.symbol + 'M14 -10l10 -10h-6M21 -4l10 -10h-6',
}
for (const key of ['V', 'I']) {
  const base = catalog[key]
  catalog[key + 'sin'] = {
    ...base,
    name: 'Синус · ' + base.unit,
    defaults: { value: base.defaults.value, frequency: 1000, offset: 0 },
  }
  catalog[key + 'pulse'] = {
    ...base,
    name: 'Импульсы · ' + base.unit,
    defaults: { value: base.defaults.value, frequency: 1000, offset: 0, duty: 50, edge: 1e-6 },
  }
}
export const params: Record<string, [string, string]> = {
  frequency: ['Частота', 'Гц'],
  offset: ['Смещение', ''],
  duty: ['Заполнение', '%'],
  edge: ['Фронт', 'с'],
  position: ['Положение', '%'],
  closed: ['Замкнут (0/1)', ''],
}
const box = 'M-24 -25H24V25H-24ZM24 0H40'
for (const [key, name] of Object.entries({
  IN: 'Логический вход',
  BTN: 'Кнопка',
  CLK: 'Тактовый генератор',
  OUT: 'Индикатор',
  AND: 'И',
  OR: 'ИЛИ',
  XOR: 'Исключающее ИЛИ',
  NOT: 'НЕ',
  FF: 'D-триггер',
  ADC: 'Пороговый вход',
  DAC: 'Цифровой выход',
})) {
  const single = ['IN', 'BTN', 'CLK', 'OUT'].includes(key)
  const pair = ['NOT', 'ADC', 'DAC'].includes(key)
  const pins = single ? ['d'] : key === 'FF' ? ['d', 'clk', 'q'] : pair ? ['a', 'b'] : ['a', 'b', 'y']
  let defaults: Record<string, number> = { delay: 1e-6 }
  if (key === 'IN') defaults = { level: 1 }
  if (key === 'CLK') defaults = { frequency: 1000, start: 0.0015 }
  if (key === 'OUT' || key === 'BTN') defaults = {}
  if (key === 'ADC') defaults = { low: 2, high: 3 }
  if (key === 'DAC') defaults = { value: 5, resistance: 100, edge: 1e-6 }
  catalog[key] = {
    name: key + ' · ' + name,
    pins,
    defaults,
    unit: 'В',
    symbol: box + (single ? '' : pair ? 'M-40 0H-24' : 'M-40 -20H-24M-40 20H-24'),
  }
}
Object.assign(params, {
  level: ['Уровень (0/1)', ''],
  delay: ['Задержка', 'с'],
  start: ['Первый фронт', 'с'],
  low: ['Нижний порог', 'В'],
  high: ['Верхний порог', 'В'],
  resistance: ['Выходное сопротивление', 'Ом'],
})
export const gateModels = {
  and2x4: 'and',
  or2x4: 'or',
  nor2x4: 'nor',
  xor2x4: 'xor',
  inv6: 'inverter',
  nand8: 'nand',
  and3x3: 'and',
}
export function standaloneGate(c: Component) {
  return c.model === 'TTL' && !!c.part && Object.hasOwn(gateModels, c.part.behavior.kind)
}
catalog.HDL = {
  name: 'HDL · Счётчик',
  pins: ['clk', 'rst', 'en', 'q0', 'q1', 'q2', 'q3'],
  defaults: {},
  symbol: 'M-24 -20H24V20H-24ZM-40 -15H-24M-40 0H-24M-40 15H-24M24 -18H40M24 -6H40M24 6H40M24 18H40',
  unit: '',
}
export const logic = [
  'HDL',
  'BTN',
  'IN',
  'CLK',
  'OUT',
  'AND',
  'OR',
  'XOR',
  'NOT',
  'FF',
  'ADC',
  'DAC',
  'NAND4',
  'TTL',
]
export function digital(model: string, pin: string) {
  if (model === 'TTL' && pin.startsWith('nc')) return false
  if (model === 'NAND4' || model === 'TTL') return pin !== 'vcc' && pin !== 'gnd'
  return model === 'ADC' ? pin === 'b' : model === 'DAC' ? pin === 'a' : logic.includes(model)
}

export const independent = (model: string) => model === 'SENSOR' || /^[VI](sin|pulse)?$/.test(model)

catalog.BTN.symbol = 'M-23 0A23 23 0 1 1 23 0A23 23 0 1 1 -23 0M23 0H40'
catalog.AVR = {
  image: { format: 'hex', capacity: 32768 },
  name: 'ATmega328P',
  pins: [
    'vcc',
    'gnd',
    ...['d', 'c', 'b'].flatMap((port) =>
      Array.from({ length: port === 'c' ? 6 : 8 }, (_, i) => 'p' + port + i),
    ),
  ],
  defaults: { frequency: 16000000 },
  unit: 'Гц',
  symbol: 'M-24 -20H24V20H-24ZM-34 -12H-24M-34 0H-24M-34 12H-24M24 -12H34M24 0H34M24 12H34',
}
catalog.PICO = {
  image: { format: 'flash', capacity: 1048576 },
  name: 'Raspberry Pi Pico · RP2040',
  pins: [
    'gp0',
    'vsys',
    'gnd',
    'gp1',
    'gp11',
    'gp9',
    'gp10',
    'gp12',
    'gp13',
    'gp8',
    'gp14',
    'gp26',
    'gp27',
    'gp28',
    'gp15',
    'gp16',
    'gp17',
    'gp18',
    'gp19',
    'gp2',
    'gp3',
    'gp4',
    'gp5',
    'gp6',
    'gp7',
    'gp20',
    'gp21',
    'gp22',
  ],
  defaults: {},
  unit: '',
  symbol: catalog.AVR.symbol,
}
catalog.PICO2 = {
  ...catalog.PICO,
  name: 'Raspberry Pi Pico 2 · RP2350 RISC-V',
  image: { format: 'flash', capacity: 520 * 1024 },
}
catalog.LCD = {
  name: 'LCD 1602 · HD44780',
  pins: ['vcc', 'gnd', 'rw', 'd4', 'd5', 'd6', 'd7', 'rs', 'e'],
  defaults: {},
  unit: '',
  symbol: 'M-32 -19H32V19H-32ZM-23 -7H18M-23 6H2',
}

catalog.PWR = {
  name: 'Шина питания VCC',
  pins: ['p'],
  defaults: {},
  unit: '',
  symbol: 'M0 0V-25M-12 -13L0 -25L12 -13',
}

catalog.HEAT = {
  name: 'Нагреватель с датчиком',
  pins: ['vcc', 'gnd', 'en', 'temp'],
  defaults: { ambient: 20, capacity: 0.5, loss: 0.25, resistance: 5 },
  unit: '',
  symbol: 'M-39 0H-27L-20 -9L-10 9L0 -9L10 9L20 -9L27 0H39M-12 -14V-23M0 -14V-23M12 -14V-23',
}
Object.assign(params, {
  ambient: ['Температура среды', '°C'],
  capacity: ['Теплоёмкость', 'Дж/К'],
  loss: ['Теплопотери', 'Вт/К'],
})

// A, D and CTRL are grouped connectors. Individual selects and INT remain explicit.
export const pinBoard = [
  'ZCPU',
  'DEC138',
  'ZGEN',
  'ZIO',
  'RGB',
  'MATRIX',
  'KEMP',
  'AUDIO',
  'FDC',
  'FLOPPY',
  'PSG',
  'SCAN',
  'TTL',
]
export const retro = [...pinBoard, 'Z80', 'DEC', 'ROM', 'RAM', 'KEY', 'TTY', 'TAP']
export const poweredModel = (c: Component) =>
  (retro.includes(c.model) && !standaloneGate(c)) || ['AVR', 'PICO', 'PICO2', 'LCD', 'HEAT'].includes(c.model)
const chip = 'M-25 -19H25V19H-25ZM-40 -12H-25M-40 0H-25M-40 12H-25M25 -12H40M25 0H40M25 12H40'
const bus = ['a', 'd', 'ctrl']
catalog.Z80 = {
  name: 'Процессор Z80',
  pins: ['vcc', 'gnd', 'int', ...bus],
  defaults: { frequency: 2000000 },
  unit: 'Гц',
  symbol: chip + 'M-9 -10H9L-9 10H9',
}
catalog.FLOPPY = {
  name: 'Дисководы A…D · TRD',
  pins: [
    'sel0',
    'sel1',
    'sel2',
    'sel3',
    'side',
    'step',
    'dir',
    'wg',
    'wd',
    'hld',
    'ip',
    'tr00',
    'wprt',
    'raw',
    'rclk',
    'clk',
  ],
  defaults: {},
  unit: '',
  symbol: chip,
}
catalog.SCAN = {
  name: 'Развёртка 256 × 192 · атрибуты',
  pins: scanPins,
  defaults: { frameLines: 312 },
  unit: '',
  symbol: chip,
}
catalog.MATRIX = {
  name: 'Матричная клавиатура 8 × 5',
  pins: [...Array.from({ length: 8 }, (_, i) => 'ka' + i), ...Array.from({ length: 5 }, (_, i) => 'kd' + i)],
  defaults: {},
  unit: '',
  symbol: chip,
}
catalog.KEMP = {
  name: 'Джойстик Kempston',
  pins: ['right', 'left', 'down', 'up', 'fire', 'fire3', 'aux', 'fire2'],
  defaults: {},
  unit: '',
  symbol: chip,
}
catalog.AUDIO = { name: 'Измеритель тона', pins: ['signal'], defaults: {}, unit: '', symbol: chip }
catalog.RGB = {
  name: 'Монитор RGBI',
  pins: rgbPins,
  defaults: {},
  unit: '',
  symbol: chip,
}
catalog.ZGEN = {
  name: 'Генератор и сброс',
  pins: ['clk', 'reset'],
  defaults: { frequency: 2000000, resetCycles: 3 },
  unit: 'Гц',
  symbol: chip,
}
catalog.ZIO = {
  name: 'Консоль Z80',
  pins: [
    ...memoryLines.filter((k) => !k.startsWith('a') || Number(k.slice(1)) < 8),
    'iorq',
    'm1',
    'rd',
    'wr',
    'int',
  ],
  defaults: { port: 16, outputPort: 32 },
  unit: '',
  symbol: chip,
}
catalog.TAP = {
  name: 'Разветвитель шин Z80',
  pins: [...bus, ...memoryLines, 'rd', 'wr'],
  defaults: {},
  unit: '',
  symbol: chip,
}
catalog.DEC = {
  name: 'Дешифратор адреса',
  pins: ['a', 'ctrl', 'y0', 'y1'],
  defaults: { base0: 0, size0: 32768, base1: 32768, size1: 32768 },
  unit: '',
  symbol: chip + 'M-10 -10L10 0L-10 10Z',
}
catalog.ROM = {
  image: { format: 'bin', capacity: 65536 },
  name: 'ПЗУ · ROM',
  pins: ['cs', ...bus],
  defaults: {},
  unit: '',
  symbol: chip + 'M-12 -7H12V7H-12Z',
}
catalog.RAM = {
  name: 'ОЗУ · RAM',
  pins: ['cs', ...bus],
  defaults: {},
  unit: '',
  symbol: chip + 'M-11 -8H11V8H-11ZM0 -8V8M-11 0H11',
}
catalog.KEY = {
  name: 'Клавиатура ASCII',
  pins: [...bus, 'int'],
  defaults: { port: 16 },
  unit: '',
  symbol: 'M-36 -14H36V14H-36ZM-28 -5H-20M-12 -5H-4M4 -5H12M20 -5H28M-19 6H19',
}
catalog.TTY = {
  name: 'Экран · 24 × 6',
  pins: bus,
  defaults: { port: 32 },
  unit: '',
  symbol: 'M-30 -21H30V14H-30ZM0 14V22M-15 22H15M-21 -12L-14 -6L-21 0M-8 0H6',
}
Object.assign(params, {
  base0: ['Y0 · начало', ''],
  base1: ['Y1 · начало', ''],
  size0: ['Y0 · байт', ''],
  size1: ['Y1 · байт', ''],
  port: ['Порт (0–255)', ''],
  outputPort: ['Порт вывода', ''],
  resetCycles: ['Сброс, тактов', ''],
  frameLines: ['Строк в кадре (312 или 320)', ''],
})
export function retroSize(model: string) {
  if (model === 'MATRIX') return [220, 170]
  if (model === 'KEMP') return [180, 100]
  if (model === 'AUDIO') return [150, 64]
  if (model === 'FLOPPY') return [160, 150]
  if (model === 'SCAN') return [160, 200]
  if (model === 'RGB') return [200, 160]
  if (model === 'ZIO') return [220, 220]
  if (model === 'TAP') return [100, 262]
  return model === 'TTY' ? [180, 110] : [100, model === 'ROM' || model === 'RAM' ? 82 : 64]
}

for (const [key, name] of Object.entries({
  TTL: 'Логика шины',
  REF: 'Справочная деталь',
  ZCPU: 'Процессор Z80',
  FDC: 'Контроллер дисковода',
  PSG: 'Звуковой генератор',
  DEC138: 'Дешифратор 3 → 8',
  NAND4: '4 × И-НЕ',
  PNP: 'Транзистор PNP',
  SCR: 'Тринистор',
  NMOS: 'N-MOSFET',
  PMOS: 'P-MOSFET',
})) {
  catalog[key] = { name, requiresPart: true, pins: [], defaults: {}, unit: '', symbol: '' }
}
