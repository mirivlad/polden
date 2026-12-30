import { coefficients, roles, ratings, validatePart, type Part, type Behavior } from './part'

const models = new Map<string, Behavior>([
  ['D', 'diode'],
  ['NPN', 'npn'],
  ['PNP', 'pnp'],
  ['NMOS', 'nmos'],
  ['PMOS', 'pmos'],
])
type Parameters = NonNullable<Part['behavior']['parameters']>
const suffixes = new Map(
  Object.entries({ t: 1e12, g: 1e9, meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 }),
)
export function spiceNumber(text: string) {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(meg|[tgkmunpf])?$/i.exec(text)
  if (!match) throw Error('Ожидается числовой номинал SPICE.')
  const n = Number(match[1]) * (suffixes.get(match[2]?.toLowerCase()) ?? 1)
  if (!Number.isFinite(n)) throw Error('Номинал вне диапазона.')
  return n
}

// A vendor card supplies numbers only. Its text never becomes a simulator command.
export function readCard(text: string) {
  if (text.length > 65536) throw Error('Файл модели больше 64 КиБ')
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('*'))
  if (lines.slice(1).some((l) => !l.startsWith('+')))
    throw Error('Нужна одна .model без директив и дополнительных строк')
  const card = /^\.model\s+([\w.-]{1,80})\s+(d|npn|pnp|nmos|pmos)\s*\(([^()]*)\)$/i.exec(
    lines.map((l, i) => (i ? l.slice(1) : l)).join(' '),
  )
  if (!card) throw Error('Ожидается .model с D, NPN, PNP, NMOS или PMOS и параметрами в скобках')
  const kind = models.get(card[2].toUpperCase())!
  const values = new Map<string, number>()
  for (const pair of card[3]
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/ ?= ?/g, '=')
    .split(/[\s,]+/)) {
    const [key, v, ...extra] = pair.toLowerCase().split('=')
    if (!/^[a-z]\w*$/.test(key) || !v || extra.length || values.has(key))
      throw Error('Повтор или ошибка параметра .model · ' + key)
    values.set(key, spiceNumber(v))
  }
  if (values.has('level')) {
    if (values.get('level') !== 1 || !['nmos', 'pmos'].includes(kind))
      throw Error('Поддерживается только LEVEL=1 для MOS')
    values.delete('level')
  }
  const parameters: Parameters = {}
  for (const key of coefficients[kind]) {
    const value = values.get(key.toLowerCase())
    if (value === undefined) throw Error('Отсутствует параметр ' + key)
    parameters[key] = value
    values.delete(key.toLowerCase())
  }
  return { kind, name: card[1], parameters, skipped: [...values.keys()] }
}

// A deliberately narrow two-column CSV. Numbers use the units of the shared contract.
export function readRatings(text: string, part: Part) {
  if (text.length > 65536) throw Error('Файл параметров больше 64 КиБ')
  const seen = new Set<string>(),
    skipped: string[] = []
  const values: Record<string, string | number> = {}
  const pins = new Set<number>()
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [key, value, ...extra] = line.split(';').map((s) => s.trim())
    if (!key || !value || extra.length || seen.has(key))
      throw Error('Проверьте строку или повтор поля ' + key)
    seen.add(key)
    if (key === 'marking') {
      if (value !== part.marking) throw Error('Другая маркировка в таблице')
    } else if (key.startsWith('pin.')) {
      const pin = part.package.pins.find((p) => 'pin.' + p.number === key)
      if (!pin || pin.label !== value) throw Error('Несовпадение вывода ' + key)
      pins.add(pin.number)
    } else if (key === 'conditions') values[key] = value
    else if (Object.hasOwn(ratings.shape, key)) {
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) throw Error('Нужное число · ' + key)
      values[key] = Number(value)
    } else skipped.push(key)
  }
  if (!seen.has('marking') || !seen.has('conditions') || Object.keys(values).length < 2)
    throw Error('Нужны marking, conditions и параметры')
  if (pins.size !== part.package.pins.length) throw Error('Нужны имена всех выводов pin.N')
  return { data: ratings.parse(values), skipped }
}

export function bindCard(original: Part, card: ReturnType<typeof readCard>, ports: Record<string, number>) {
  if (!roles[card.kind].every((k) => ports[k])) throw Error('Сопоставьте все роли с выводами')
  if (original.behavior.kind !== 'reference' && original.behavior.kind !== card.kind)
    throw Error('Тип модели отличается от функции детали')
  if (
    original.behavior.kind !== 'reference' &&
    roles[card.kind].some((k) => ports[k] !== original.behavior.ports[k])
  )
    throw Error('Назначение выводов отличается от паспорта')
  return validatePart({ ...original, behavior: { kind: card.kind, ports, parameters: card.parameters } })
}
