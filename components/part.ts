import { z } from 'zod'

// The contract is independent of the schematic, solver and storage used by a client.
const name = z.string().trim().min(1).max(80)
const coordinate = z.int().min(-400).max(400).multipleOf(10)
const point = { x: coordinate, y: coordinate }
const pin = z.strictObject({
  number: z.int().min(1).max(256),
  label: name.max(20),
  direction: z.enum(['input', 'output', 'io', 'power', 'ground', 'passive', 'tristate', 'nc']),
  pad: name.optional(),
})
const graphic = z.discriminatedUnion('type', [
  z.strictObject({ type: z.enum(['line', 'rect', 'circle']), ...point, x2: coordinate, y2: coordinate }),
  z.strictObject({ type: z.literal('text'), ...point, text: name }),
])
const section = z.strictObject({
  name: name.max(12),
  pins: z
    .array(z.strictObject({ number: pin.shape.number, ...point }))
    .min(1)
    .max(256),
  graphics: z.array(graphic).max(128),
})
export const coefficientNames = {
  Is: 'Ток насыщения Is, А',
  N: 'Коэффициент N',
  Bf: 'Усиление Bf',
  Vto: 'Порог Vto, В',
  Rg: 'Шунт затвора Rg, Ом',
  Rb: 'Шунт базы PNP Rb, Ом',
  Kp: 'Kp, А/В²',
}
export const coefficients: Record<string, (keyof typeof coefficientNames)[]> = {
  scr: ['Is', 'Bf', 'Rg', 'Rb'],
  diode: ['Is', 'N'],
  npn: ['Is', 'Bf'],
  pnp: ['Is', 'Bf'],
  nmos: ['Vto', 'Kp'],
  pmos: ['Vto', 'Kp'],
}
const param = z.number().min(0).max(1e12)
export const timingFields = {
  maxHz: param.positive().optional(),
  addressNs: param.optional(),
  mreqNs: param.optional(),
  readNs: param.optional(),
  setupNs: param.optional(),
  selectNs: param.optional(),
  enableNs: param.optional(),
}
export const ratings = z.strictObject({
  ...timingFields,
  minV: param.optional(),
  maxV: param.optional(),
  accessNs: param.positive().optional(),
  riseNs: param.positive().optional(),
  fallNs: param.positive().optional(),
  resistanceOhm: param.optional(),
  powerMw: param.optional(),
  lowInV: param.optional(),
  highInV: param.optional(),
  lowOutV: param.optional(),
  highOutV: param.optional(),
  inputMa: param.optional(),
  outputMa: param.optional(),
  conditions: z.string().max(512),
})
const bus = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => prefix + i)
export const memoryLines = [...bus('a', 15), ...bus('d', 8)]
// DIP pin order, starting at pin 1. Models use roles, never package indices.
export const ttlOrders = {
  xor2x4: 'a1 b1 y1 a2 b2 y2 gnd y3 a3 b3 y4 a4 b4 vcc',
  and3x3: 'a1 b1 a2 b2 c2 y2 gnd y3 a3 b3 c3 y1 c1 vcc',
  nand8: 'a2 a3 a4 a5 a6 a7 gnd y nc9 nc10 a0 a1 nc13 vcc',
  mux153: 'g0 s1 d3 d2 d1 d0 y0 gnd y1 d4 d5 d6 d7 s0 g1 vcc',
  reg175: 'clr q0 nq0 d0 d1 nq1 q1 gnd clk q2 nq2 d2 d3 nq3 q3 vcc',
  count93: 'ckb r1 r2 nc4 vcc nc6 nc7 q2 q1 gnd q3 q0 nc13 cka',
  count193: 'd1 q1 q0 down up q2 q3 gnd d3 d2 load co bo reset d0 vcc',
  count161: 'clr clk d0 d1 d2 d3 enp gnd load ent q3 q2 q1 q0 rco vcc',
  and2x4: 'a1 b1 y1 a2 b2 y2 gnd y3 a3 b3 y4 a4 b4 vcc',
  or2x4: 'a1 b1 y1 a2 b2 y2 gnd y3 a3 b3 y4 a4 b4 vcc',
  nor2x4: 'y1 a1 b1 y2 a2 b2 gnd a3 b3 y3 a4 b4 y4 vcc',
  inv6: 'a1 y1 a2 y2 a3 y3 gnd y4 a4 y5 a5 y6 a6 vcc',
  mux257: 's a0 b0 y0 a1 b1 y1 gnd y2 b2 a2 y3 b3 a3 oe vcc',
  buffer240: 'oe1 a0 y4 a1 y5 a2 y6 a3 y7 gnd a7 y3 a6 y2 a5 y1 a4 y0 oe2 vcc',
  buffer241: 'oe1 a0 y4 a1 y5 a2 y6 a3 y7 gnd a7 y3 a6 y2 a5 y1 a4 y0 oe2 vcc',
  buffer367: 'oe1 a0 y0 a1 y1 a2 y2 gnd y3 a3 y4 a4 y5 a5 oe2 vcc',
  decoder155: 'c1 g1 b y3 y2 y1 y0 gnd y4 y5 y6 y7 a g2 c2 vcc',
  buffer244: 'oe1 a0 y4 a1 y5 a2 y6 a3 y7 gnd a7 y3 a6 y2 a5 y1 a4 y0 oe2 vcc',
  dff74: 'clr0 d0 clk0 pre0 q0 nq0 gnd nq1 q1 pre1 clk1 d1 clr1 vcc',
  reg174: 'clr q0 d0 d1 q1 d2 q2 gnd clk q3 d3 q4 d4 d5 q5 vcc',
  reg374: 'oe q0 d0 d1 q1 q2 d2 d3 q3 gnd clk q4 d4 d5 q5 q6 d6 d7 q7 vcc',
}
export type TTL = keyof typeof ttlOrders
export const ttlRoles = Object.fromEntries(
  Object.entries(ttlOrders).map(([k, v]) => [k, v.split(' ')]),
) as Record<TTL, string[]>
const fdcPins =
  'nc1 we cs re a0 a1 d0 d1 d2 d3 d4 d5 d6 d7 step dir early late mr gnd vcc test hlt clk rg rclk raw hld tg43 wg wd ready wf tr00 ip wprt dden drq intrq'.split(
    ' ',
  )
export const roles = {
  fd1793: [...fdcPins, 'vdd'],
  mb8877: [...fdcPins, 'nc40'],
  ...ttlRoles,
  flash512x8: [...bus('a', 19), ...bus('d', 8), 'cs', 'oe', 'we', 'vcc', 'gnd'],
  sram512x8: [...bus('a', 19), ...bus('d', 8), 'cs', 'oe', 'we', 'vcc', 'gnd'],
  reference: [],
  ym2149: [
    'gnd',
    'nc2',
    'outb',
    'outa',
    'nc5',
    ...bus('iob', 8),
    ...bus('ioa', 8),
    'clk',
    'reset',
    'a9',
    'a8',
    'sel',
    'bdir',
    'bc2',
    'bc1',
    ...bus('d', 8),
    'outc',
    'test',
    'vcc',
  ],
  z80cpu: [
    ...bus('a', 16),
    ...bus('d', 8),
    'vcc',
    'gnd',
    'clk',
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
  ],
  decoder138: ['a', 'b', 'c', 'g2a', 'g2b', 'g1', ...bus('y', 8), 'gnd', 'vcc'],
  eprom32x8: [...memoryLines, 'cs', 'oe', 'vpp', 'vcc', 'gnd'],
  eeprom32x8: [...memoryLines, 'cs', 'oe', 'we', 'vcc', 'gnd'],
  sram32x8: [...memoryLines, 'cs', 'oe', 'we', 'vcc', 'gnd'],
  nand2x4: ['a1', 'b1', 'y1', 'a2', 'b2', 'y2', 'a3', 'b3', 'y3', 'a4', 'b4', 'y4', 'gnd', 'vcc'],
  scr: ['a', 'k', 'g'],
  diode: ['a', 'k'],
  npn: ['c', 'b', 'e'],
  pnp: ['c', 'b', 'e'],
  nmos: ['d', 'g', 's'],
  pmos: ['d', 'g', 's'],
  resistor: ['a', 'b'],
}
export const partFormat = z.strictObject({
  format: z.literal('polden.part/1'),
  marking: name,
  manufacturer: name,
  revision: name.max(24),
  purpose: name,
  source: z.string().trim().min(1).max(512),
  license: z.string().trim().min(1).max(160),
  package: z.strictObject({
    name,
    pins: z.array(pin).min(1).max(256),
    footprint: z.string().trim().min(1).max(256).optional(),
    model3d: z.string().trim().min(1).max(256).optional(),
  }),
  sections: z.array(section).min(1).max(32),
  ratings,
  behavior: z.strictObject({
    kind: z.enum(Object.keys(roles) as [keyof typeof roles, ...(keyof typeof roles)[]]),
    ports: z.record(z.string().regex(/^[a-z][a-z0-9]{0,15}$/), pin.shape.number),
    parameters: z
      .strictObject({
        Is: z.number().positive().max(1).optional(),
        N: z.number().positive().max(100).optional(),
        Bf: z.number().positive().max(1e6).optional(),
        Vto: z.number().min(-1000).max(1000).optional(),
        Rg: param.positive().optional(),
        Rb: param.positive().optional(),
        Kp: z.number().positive().max(1e6).optional(),
      })
      .optional(),
    verification: z.string().max(256).optional(),
  }),
})
export type Part = z.infer<typeof partFormat>
export type Section = Part['sections'][number]
export type Contact = Part['package']['pins'][number]
export type Behavior = Part['behavior']['kind']
// Instance data accepted by each behavior, independent of the catalog it came from.
export const initialImage: Partial<Record<Behavior, { format: 'bin'; capacity: number }>> = {
  flash512x8: { format: 'bin', capacity: 524288 },
  eprom32x8: { format: 'bin', capacity: 32768 },
  eeprom32x8: { format: 'bin', capacity: 32768 },
}
export function validatePart(data: unknown): Part {
  const result = partFormat.safeParse(data)
  if (!result.success) throw Error('Проверьте поле детали «' + result.error.issues[0].path.join('.') + '»')
  const p = result.data
  const numbers = new Set(p.package.pins.map((pin) => pin.number))
  const unique = (values: unknown[]) => new Set(values).size === values.length
  if (
    numbers.size !== p.package.pins.length ||
    !unique(p.package.pins.map((pin) => pin.pad ?? String(pin.number)))
  )
    throw Error('Повтор номера вывода или площадки')
  if (!unique(p.sections.map((s) => s.name))) throw Error('Повтор имени секции')
  for (const s of p.sections) {
    if (!unique(s.pins.map((pin) => pin.x + ',' + pin.y))) throw Error('Совпадают выводы секции ' + s.name)
    for (const pin of s.pins)
      if (!numbers.delete(pin.number)) throw Error('Лишний или повторный вывод №' + pin.number)
  }
  if (numbers.size) throw Error('Не все выводы размещены на УГО')
  const { kind, ports } = p.behavior
  const expected = roles[kind]
  if (kind === 'scr' && !p.behavior.parameters) throw Error('Для тринистора задайте Is, Bf, Rg и Rb')
  if (p.behavior.parameters) {
    const keys = Object.keys(p.behavior.parameters).sort()
    if (!coefficients[kind] || keys.join() !== [...coefficients[kind]].sort().join())
      throw Error('Проверьте параметры модели ' + kind)
  }
  if (
    expected.length !== Object.keys(ports).length ||
    !unique(Object.values(ports)) ||
    expected.some((key) => !p.package.pins.some((pin) => pin.number === ports[key])) ||
    (kind !== 'reference' && expected.length !== p.package.pins.length)
  )
    throw Error('Выводы не соответствуют модели ' + kind)
  for (const role of expected) {
    const pin = p.package.pins.find((pin) => pin.number === ports[role])!
    const dir = pinDirection(kind, role)
    if (dir && pin.direction !== dir) throw Error('Проверьте направление №' + pin.number + ' · ' + role)
  }
  const r = p.ratings
  if ((r.minV ?? 0) > (r.maxV ?? Infinity)) throw Error('Минимум питания выше максимума')
  if (kind === 'nand2x4' && (!r.riseNs || !r.fallNs)) throw Error('Задайте обе задержки И-НЕ')
  return p
}
export function roleOf(p: Part, number: number) {
  return Object.keys(p.behavior.ports).find((key) => p.behavior.ports[key] === number) ?? 'p' + number
}

export function pinDirection(kind: Behavior, role: string): Contact['direction'] | undefined {
  if (role === 'gnd') return 'ground'
  if (role === 'vcc' || role === 'vpp') return 'power'
  if (kind === 'nand2x4' || kind === 'decoder138') return role.startsWith('y') ? 'output' : 'input'
  if (kind === 'fd1793' || kind === 'mb8877') {
    if (role.startsWith('nc')) return 'nc'
    if (role === 'vdd') return 'power'
    if (/^d[0-7]$/.test(role)) return 'io'
    return ['step', 'dir', 'early', 'late', 'rg', 'hld', 'tg43', 'wg', 'wd', 'drq', 'intrq'].includes(role)
      ? 'output'
      : 'input'
  }
  if (kind === 'ym2149') {
    if (role.startsWith('nc') || role === 'test') return 'nc'
    if (role.startsWith('out')) return 'output'
    return /^(io|d)/.test(role) ? 'io' : 'input'
  }
  if (kind === 'z80cpu') {
    if (role.startsWith('d')) return 'io'
    if (['clk', 'int', 'nmi', 'wait', 'busreq', 'reset'].includes(role)) return 'input'
    return ['busack', 'halt', 'm1', 'rfsh'].includes(role) ? 'output' : 'tristate'
  }
  if (Object.hasOwn(ttlOrders, kind)) {
    if (role.startsWith('nc')) return 'nc'
    if (['co', 'bo', 'rco'].includes(role)) return 'output'
    if (!/^(y|n?q)/.test(role)) return 'input'
    return ['reg374', 'buffer240', 'buffer241', 'buffer244', 'buffer367', 'mux257'].includes(kind)
      ? 'tristate'
      : 'output'
  }
  if (kind.endsWith('512x8'))
    return role.startsWith('d') ? (kind === 'flash512x8' ? 'tristate' : 'io') : 'input'
  if (kind.endsWith('32x8'))
    return role.startsWith('d') ? (kind === 'eprom32x8' ? 'tristate' : 'io') : 'input'
}
