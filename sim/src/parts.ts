import { catalog, gateModels } from './catalog'
import {
  initialImage,
  coefficientNames,
  roles,
  roleOf,
  type Part,
  type Behavior,
} from '../../components/part'
import type { Component, Point } from './project'
export { stockParts } from '../../components/stock'
export { roles, roleOf, validatePart } from '../../components/part'

export const binding: Record<Behavior, string> = {
  reference: 'REF',
  sram512x8: 'RAM',
  flash512x8: 'ROM',
  xor2x4: 'TTL',
  and3x3: 'TTL',
  nand8: 'TTL',
  mux153: 'TTL',
  reg175: 'TTL',
  count93: 'TTL',
  count193: 'TTL',
  count161: 'TTL',
  and2x4: 'TTL',
  or2x4: 'TTL',
  nor2x4: 'TTL',
  inv6: 'TTL',
  mux257: 'TTL',
  buffer244: 'TTL',
  buffer240: 'TTL',
  buffer241: 'TTL',
  ym2149: 'PSG',
  decoder155: 'TTL',
  buffer367: 'TTL',
  fd1793: 'FDC',
  mb8877: 'FDC',
  reg374: 'TTL',
  reg174: 'TTL',
  dff74: 'TTL',
  z80cpu: 'ZCPU',
  decoder138: 'DEC138',
  eprom32x8: 'ROM',
  eeprom32x8: 'ROM',
  sram32x8: 'RAM',
  nand2x4: 'NAND4',
  scr: 'SCR',
  diode: 'D',
  npn: 'Q',
  pnp: 'PNP',
  nmos: 'NMOS',
  pmos: 'PMOS',
  resistor: 'R',
}
export function imageProfile(c: Component) {
  return c.part ? initialImage[c.part.behavior.kind] : catalog[c.model]?.image
}
export function ports(part: Part) {
  const keys = roles[part.behavior.kind]
  return keys.length ? keys : part.package.pins.map((pin) => roleOf(part, pin.number))
}
export function offsets(part: Part) {
  return part.sections.map((_, i) => ({ x: (i % 3) * 220, y: Math.floor(i / 3) * 180 }))
}
export function rotate({ x, y }: Point, turn: number) {
  for (let i = 0; i < turn; i++) [x, y] = [-y, x]
  return { x, y }
}
export function contactPositions(c: Component) {
  const part = c.part!
  const positions = new Map<string, Point>()
  part.sections.forEach((s, i) => {
    const offset = c.offsets![i]
    for (const pin of s.pins) {
      const pos = rotate({ x: pin.x + offset.x, y: pin.y + offset.y }, c.turn)
      positions.set(roleOf(part, pin.number), { x: c.x + pos.x, y: c.y + pos.y })
    }
  })
  return ports(part).map((role) => ({ key: c.id + '.' + role, ...positions.get(role)! }))
}

export const directionNames = {
  input: 'Вход',
  output: 'Выход',
  io: 'Вход/выход',
  power: 'Питание',
  ground: 'Общий',
  passive: 'Пассивный',
  tristate: 'Выход Z',
  nc: 'NC',
}
export const ratingNames = {
  minV: 'Питание от, В',
  maxV: 'Питание до, В',
  accessNs: 'Доступ, нс',
  selectNs: 'tCE или A → Y, нс',
  enableNs: 'tOE или G → Y, нс',
  maxHz: 'Частота до, Гц',
  addressNs: 'CLK → A, нс',
  mreqNs: 'CLK → /MREQ, нс',
  readNs: 'CLK → /RD, нс',
  setupNs: 'Установка данных, нс',
  riseNs: 'Фронт, нс',
  fallNs: 'Спад, нс',
  resistanceOhm: 'Сопротивление, Ом',
  powerMw: 'Мощность, мВт',
  lowInV: 'VIL max, В',
  highInV: 'VIH min, В',
  lowOutV: 'VOL max, В',
  highOutV: 'VOH min, В',
  inputMa: 'Ток входа, мА',
  outputMa: 'Ток выхода, мА',
}
export function passportRows(p: Part) {
  const r = p.ratings
  const entries = Object.entries(ratingNames).flatMap(([k, name]) => {
    const value = r[k as keyof typeof ratingNames]
    return value === undefined ? [] : [[name, String(value)]]
  })
  const parameters = p.behavior.parameters
  if (parameters)
    for (const key of Object.keys(parameters) as (keyof typeof coefficientNames)[]) {
      entries.push([coefficientNames[key], String(parameters[key])])
    }
  return new Map<string, string>([
    ['Маркировка', p.marking],
    ['Назначение', p.purpose],
    ['Производитель', p.manufacturer],
    ['Корпус', p.package.name],
    ['Выводов', p.package.pins.length.toString()],
    ['Модель', p.behavior.kind],
    [
      'Область расчёта',
      binding[p.behavior.kind] === 'FDC'
        ? 'Секторы TRD · без записи потока дорожки'
        : p.behavior.kind === 'ym2149'
          ? 'Шина, регистры и тоны A/B/C · без шума, огибающей и портов'
          : p.behavior.kind === 'reference'
            ? 'Только справка'
            : Object.hasOwn(gateModels, p.behavior.kind)
              ? r.riseNs && r.fallNs
                ? 'Логика и задержки · на шине без задержек'
                : 'Логика шины · задержки не заданы'
              : binding[p.behavior.kind] === 'TTL' ||
                  p.behavior.kind.endsWith('512x8') ||
                  (p.behavior.kind === 'z80cpu' && !p.ratings.maxHz) ||
                  (p.behavior.kind === 'decoder138' && !p.ratings.selectNs)
                ? 'Логика шины · без задержек'
                : p.behavior.kind === 'nand2x4'
                  ? 'Логика и задержки'
                  : p.behavior.kind === 'z80cpu' ||
                      p.behavior.kind === 'decoder138' ||
                      p.behavior.kind.endsWith('32x8')
                    ? 'Логика шины и проверка M1'
                    : 'Электрическая · ngspice',
    ],
    ['Версия', p.revision],
    ...(entries as [string, string][]),
    ['Условия', r.conditions || 'Не указаны'],
    ['Проверка', p.behavior.verification || 'Нет протокола'],
    ['Источник', p.source],
    ['Лицензия', p.license],
    ['Посадочное место', p.package.footprint ?? '—'],
    ['3D', p.package.model3d ?? '—'],
  ])
}
const ktSuffix: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ж: 'zh',
  и: 'i',
  к: 'k',
  н: 'n',
  р: 'r',
  м: 'm',
}
export function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(
      /(?:кт|kt)[- ]?(\d+)([абвгдежикнрм]*)/g,
      (_, digits, suffix: string) => 'kt' + digits + [...suffix].map((c) => ktSuffix[c]).join(''),
    )
    .replace(/кр/g, 'kr')
    .replace(/кф/g, 'kf')
    .replace(/ид/g, 'id')
    .replace(/тм/g, 'tm')
    .replace(/кп/g, 'kp')
    .replace(/ап/g, 'ap')
    .replace(/ир/g, 'ir')
    .replace(/ие/g, 'ie')
    .replace(/лп/g, 'lp')
    .replace(/лн/g, 'ln')
    .replace(/ли/g, 'li')
    .replace(/лл/g, 'll')
    .replace(/ле/g, 'le')
    .replace(/вм/g, 'vm')
    .replace(/ла/g, 'la')
    .replace(/к/g, 'k')
    .replace(/([0-9])а(?=\s|$)/g, '$1a')
    .replace(/[^a-zа-яё0-9]/g, '')
}
export function matches(p: Part, query: string, v: number, ns: number, inputs: number, outputs: number) {
  const r = p.ratings
  const text = normalize([p.marking, p.purpose, p.manufacturer, p.package.name, p.behavior.kind].join(' '))
  if (!query.split(/\s+/).every((word) => text.includes(normalize(word)))) return false
  if (!isNaN(v) && (r.minV === undefined || r.maxV === undefined || v < r.minV || v > r.maxV)) return false
  const delay =
    r.accessNs ??
    (p.behavior.kind === 'decoder138'
      ? Math.max(r.selectNs ?? NaN, r.enableNs ?? NaN)
      : Math.max(r.riseNs ?? NaN, r.fallNs ?? NaN))
  if (!isNaN(ns) && !(delay <= ns)) return false
  const count = (dirs: string[]) => p.package.pins.filter((pin) => dirs.includes(pin.direction)).length
  return (
    (isNaN(inputs) || count(['input', 'io']) === inputs) &&
    (isNaN(outputs) || count(['output', 'io', 'tristate']) === outputs)
  )
}

// Signal labels can be local to a manufacturer. Nets follow the model role.
export function samePinout(a: Part, b: Part) {
  return (
    a.behavior.kind !== 'reference' &&
    a.behavior.kind === b.behavior.kind &&
    a.package.pins.every(
      (pin) =>
        b.behavior.ports[roleOf(a, pin.number)] === pin.number &&
        b.package.pins.find((q) => q.number === pin.number)?.direction === pin.direction,
    )
  )
}
