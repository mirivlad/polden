import { z } from 'zod'

// Store topology and numbers only. No source text is passed to the solver.
const node = z.string().regex(/^[a-z][a-z0-9]{0,15}$/)
export const subcircuit = z.strictObject({
  type: z.literal('SUBCKT'),
  pins: z.array(node).min(2).max(8),
  parts: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[RLC][A-Za-z0-9_]{1,23}$/),
        a: node,
        b: node,
        value: z.number().positive().max(1e12),
      }),
    )
    .min(1)
    .max(32),
})
export type Subcircuit = z.infer<typeof subcircuit>

export function validateBlock(block: Subcircuit) {
  const { pins, parts } = block
  if (parts.some(({ a, b }) => a === 'gnd' || b === 'gnd'))
    throw Error('Для земли используйте явный вывод с именем, отличным от GND.')
  if (new Set(pins).size !== pins.length) throw Error('Выводы подсхемы должны быть разными.')
  const names = new Set<string>()
  const counts = new Map<string, number>()
  for (const { id, a, b } of parts) {
    if (names.has(id.toLowerCase()) || a === b) throw Error('Повтор имени или замыкание в ' + id)
    names.add(id.toLowerCase())
    for (const n of [a, b]) counts.set(n, (counts.get(n) ?? 0) + 1)
  }
  for (const pin of pins) if (!counts.has(pin)) throw Error('Нет соединения с выводом ' + pin)
  for (const [n, count] of counts)
    if (count === 1 && !pins.includes(n)) throw Error('Выберите внешний вывод для узла ' + n)
  const reached = new Set([pins[0]])
  for (let size = 0; size !== reached.size;) {
    size = reached.size
    for (const { a, b } of parts) if (reached.has(a) || reached.has(b)) reached.add(a).add(b)
  }
  if (reached.size !== counts.size) throw Error('Подсхема содержит изолированную цепь.')
}

const factors = new Map(
  Object.entries({
    t: 1e12,
    g: 1e9,
    meg: 1e6,
    k: 1e3,
    m: 1e-3,
    u: 1e-6,
    n: 1e-9,
    p: 1e-12,
    f: 1e-15,
  }),
)
function value(token: string) {
  const match = /^((?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(meg|[tgkmunpf])?$/i.exec(token)
  if (!match) throw Error('Ожидается числовой номинал SPICE.')
  const n = Number(match[1]) * (factors.get(match[2]?.toLowerCase()) ?? 1)
  if (!(n > 0 && n <= 1e12)) throw Error('Номинал вне диапазона.')
  return n
}

export function parseSpice(text: string) {
  if (text.length > 4096) throw Error('Файл SPICE больше 4 КиБ.')
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('*'))
  const header = lines.shift() ?? ''
  const card = /^\.model\s+([a-z0-9_]+)\s+(d|npn)\s*\(([^()]*)\)$/i.exec(header)
  if (card && !lines.length) {
    const type = card[2].toUpperCase()
    const fields = new Map<string, number>()
    for (const pair of card[3]
      .trim()
      .replace(/\s*=\s*/g, '=')
      .split(/[\s,]+/)) {
      const [k, v, ...extra] = pair.toLowerCase().split('=')
      if (!k || !v || extra.length || fields.has(k)) throw Error('Повтор или ошибка параметра .model.')
      fields.set(k, value(v))
    }
    const key = type === 'D' ? 'n' : 'bf'
    if (fields.size !== 2 || !fields.has('is') || !fields.has(key)) throw Error('Нужны только Is и ' + key)
    return { type, Is: fields.get('is'), [type === 'D' ? 'N' : 'Bf']: fields.get(key) }
  }
  const [kind, name, ...ports] = header.toLowerCase().split(/\s+/)
  const [end, closing, ...extra] = (lines.pop() ?? '').toLowerCase().split(/\s+/)
  if (
    kind !== '.subckt' ||
    !name ||
    !/^[a-z0-9_]+$/.test(name) ||
    end !== '.ends' ||
    (closing && closing !== name) ||
    extra.length
  )
    throw Error('Ожидается одна .model или .subckt с соответствующим .ends.')
  // Give numeric nodes distinct, valid terminal IDs. Ground must be an explicit port.
  const numbers = new Set<string>()
  const words = new Set<string>()
  function net(token: string) {
    const raw = token.toLowerCase()
    if (/^[1-9]\d*$/.test(raw)) {
      numbers.add('p' + raw)
      return 'p' + raw
    }
    words.add(raw)
    return raw
  }
  const block = subcircuit.parse({
    type: 'SUBCKT',
    pins: ports.map(net),
    parts: lines.map((line) => {
      const [id, a, b, v, ...other] = line.split(/\s+/)
      if (!/^[rlc]/i.test(id) || !v || other.length)
        throw Error('В подсхеме разрешены только R, L и C с двумя узлами и числом.')
      return { id: id[0].toUpperCase() + id.slice(1), a: net(a), b: net(b), value: value(v) }
    }),
  })
  for (const n of numbers) if (words.has(n)) throw Error('Неоднозначное имя узла ' + n)
  validateBlock(block)
  return block
}

export function blockLines(block: Subcircuit, name: string, params?: Record<string, number>) {
  // Remap node names, including SPICE keywords, in the solver's private namespace.
  const nodes = new Map<string, string>()
  function net(key: string) {
    if (!params) return key
    if (!nodes.has(key)) nodes.set(key, 'p' + (nodes.size + 1))
    return nodes.get(key)!
  }
  return [
    '.subckt ' + name + ' ' + block.pins.map(net).join(' '),
    ...block.parts.map(({ id, a, b, value }, i) =>
      [params ? id[0] + (i + 1) : id, net(a), net(b), params?.[id] ?? value].join(' '),
    ),
    '.ends ' + name,
  ]
}
