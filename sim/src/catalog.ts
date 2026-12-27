// Named pins remain stable when an instance moves or rotates.
export type Part = {
  name: string
  pins: string[]
  defaults: Record<string, number>
  unit: string
  symbol: string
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
export const logic = ['BTN', 'IN', 'CLK', 'OUT', 'AND', 'OR', 'XOR', 'NOT', 'FF', 'ADC', 'DAC']
export function digital(model: string, pin: string) {
  return model === 'ADC' ? pin === 'b' : model === 'DAC' ? pin === 'a' : logic.includes(model)
}

export const independent = (model: string) => model === 'SENSOR' || /^[VI](sin|pulse)?$/.test(model)
