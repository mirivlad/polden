import { validatePart, type Part, type Contact, type Section } from './part'

// Read data only. No path, URL, environment variable or model reference is resolved.
export type List = (List | string)[]
export function parse(text: string, root: string): List {
  if (text.length > 8 * 1024 * 1024) throw Error('Размер файла превышает 8 МиБ')
  const rows: List = []
  const stack = [rows]
  const lexer = /\s+|;[^\n]*|[()]|"(?:[^"\\]|\\["\\nrt])*"|[^\s();"\x00-\x1f]+/gy
  let count = 0
  while (lexer.lastIndex < text.length) {
    const t = lexer.exec(text)?.[0]
    if (!t || ++count > 2000000 || stack.length > 48)
      throw Error('Повреждённый или слишком сложный файл KiCad')
    if (t[0] === ';' || /^\s/.test(t)) continue
    const parent = stack[stack.length - 1]
    if (t === '(') {
      const row: List = []
      parent.push(row)
      stack.push(row)
    } else if (t === ')') {
      if (stack.length === 1) throw Error('Лишняя скобка KiCad')
      stack.pop()
    } else parent.push(t[0] === '"' ? JSON.parse(t) : t)
  }
  const doc = rows[0]
  if (stack.length !== 1 || rows.length !== 1 || !Array.isArray(doc) || doc[0] !== root)
    throw Error('Ожидается ' + root)
  return doc
}
export function all(row: List, key: string) {
  return row.filter((v): v is List => Array.isArray(v) && v[0] === key)
}
export function atom(row: List, index = 1) {
  if (typeof row[index] !== 'string') throw Error('Проверьте значение поля KiCad')
  return row[index]
}
export function field(row: List, key: string) {
  const found = all(row, key)
  if (found.length !== 1) throw Error('Требуется одно поле ' + key)
  return atom(found[0])
}
function number(id: string) {
  if (!/^[1-9]\d{0,2}$/.test(id) || Number(id) > 256) throw Error('Требуется числовой вывод 1…256 · ' + id)
  return Number(id)
}

export function readSymbols(text: string) {
  const library = parse(text, 'kicad_symbol_lib')
  const symbols = new Map<string, List>()
  for (const row of all(library, 'symbol')) {
    const name = atom(row)
    if (!name || symbols.has(name)) throw Error('Неоднозначная маркировка ' + name)
    if (symbols.size >= 5000) throw Error('Разделите библиотеку на файлы до 5000 символов')
    symbols.set(name, row)
  }
  if (!symbols.size) throw Error('Нет символов KiCad')
  return symbols
}

const types = new Map<string, Contact['direction']>([
  ['input', 'input'],
  ['output', 'output'],
  ['bidirectional', 'io'],
  ['tri_state', 'tristate'],
  ['passive', 'passive'],
  ['no_connect', 'nc'],
  ['power_in', 'power'],
  ['power_out', 'power'],
])

function section(id: number, rows: List[], pins: Contact[]): Section {
  const left: number[] = [],
    right: number[] = []
  for (const row of rows) {
    const n = number(field(row, 'number'))
    const name = field(row, 'name')
    const kind = atom(row)
    let direction = types.get(kind)
    if (!direction) throw Error('Неизвестный тип вывода ' + kind + ' №' + n)
    if (direction === 'power' && /^(GND|VSS|AGND|DGND)$/i.test(name)) direction = 'ground'
    const label = name === '~' || !name ? 'P' + n : name
    pins.push({ number: n, pad: String(n), label, direction })
    const at = all(row, 'at')
    if (at.length !== 1) throw Error('Проверьте положение вывода №' + n)
    const angle = at[0][3] ?? '0'
    if (!['0', '90', '180', '270'].includes(String(angle))) throw Error('Наклонный вывод №' + n)
    const side = angle === '180' || angle === '90' ? right : left
    side.push(n)
  }
  const size = Math.max(left.length, right.length)
  if (size > 20) throw Error('Более 20 контактов на стороне секции ' + id)
  const half = Math.max(40, 20 * size)
  const positions = (list: number[], x: number) =>
    list.map((number, i) => ({ number, x, y: 40 * i - 20 * (list.length - 1) }))
  return {
    name: String(id),
    pins: [...positions(left, -100), ...positions(right, 100)],
    graphics: [{ type: 'rect', x: -80, x2: 80, y: -half, y2: half }],
  }
}

export function importSymbol(
  symbols: ReturnType<typeof readSymbols>,
  marking: string,
  source: string,
  license: string,
  mod?: string,
) {
  let base = marking
  const lineage = new Set<string>()
  const properties = new Map<string, string>()
  const skipped = new Set<string>()
  let row: List
  while (true) {
    if (lineage.has(base) || lineage.size >= 32) throw Error('Цикл или слишком длинная цепочка наследования')
    lineage.add(base)
    const current = symbols.get(base)
    if (!current) throw Error('Нет символа ' + base)
    row = current
    const keys = new Set<string>()
    for (const entry of all(row, 'property')) {
      const key = atom(entry)
      if (keys.has(key)) throw Error('Повтор свойства ' + key)
      keys.add(key)
      if (!properties.has(key)) properties.set(key, atom(entry, 2))
    }
    for (const child of row)
      if (Array.isArray(child) && !['property', 'symbol', 'pin', 'extends'].includes(atom(child, 0)))
        skipped.add(atom(child, 0))
    if (!all(row, 'extends').length) break
    if (all(row, 'pin').length || all(row, 'symbol').length)
      throw Error('Переопределение выводов в производном символе')
    base = field(row, 'extends')
  }
  for (const key of properties.keys())
    if (!['Footprint', 'Manufacturer', 'Description'].includes(key)) skipped.add(key)
  const groups = new Map<number, List[]>()
  const common = all(row, 'pin')
  for (const unit of all(row, 'symbol')) {
    const name = atom(unit)
    const match = /_(\d+)_([012])$/.exec(name)
    if (!match || name.slice(0, match.index) !== base) throw Error('Проверьте имя секции ' + name)
    if (match[2] === '2') {
      skipped.add('альтернативное УГО')
      continue
    }
    for (const child of unit) if (Array.isArray(child) && child[0] !== 'pin') skipped.add(atom(child, 0))
    const id = Number(match[1])
    const contacts = all(unit, 'pin')
    if (!Number.isSafeInteger(id) || id > 9999) throw Error('Неверный номер секции')
    if (contacts.length > 256) throw Error('Слишком много контактов')
    if (id === 0) common.push(...contacts)
    else if (contacts.length) {
      const existing = groups.get(id) ?? []
      existing.push(...contacts)
      groups.set(id, existing)
    }
  }
  // Common pins belong to the same physical package and must appear just once.
  if (common.length) groups.set(groups.size ? 0 : 1, common)
  if (groups.size > 32 || [...groups.values()].reduce((n, g) => n + g.length, 0) > 256)
    throw Error('Слишком много секций или выводов')
  const pins: Contact[] = []
  const sections = [...groups].sort(([a], [b]) => a - b).map(([id, rows]) => section(id, rows, pins))
  if (!pins.length) throw Error('Нет выводов в основном варианте УГО')
  const pkg: Part['package'] = { name: 'Не указан', pins }
  const link = properties.get('Footprint')
  if (link) pkg.footprint = link
  if (mod !== undefined) {
    const footprint = parse(mod, 'footprint')
    const name = atom(footprint)
    for (const child of footprint)
      if (Array.isArray(child) && !['pad', 'model'].includes(atom(child, 0))) skipped.add(atom(child, 0))
    if (link && link.split(':').at(-1) !== name) throw Error('Посадочное место не соответствует ' + link)
    const pads = new Set<number>()
    for (const pad of all(footprint, 'pad')) {
      if (atom(pad) === '' && atom(pad, 2) === 'np_thru_hole') continue
      const n = number(atom(pad))
      if (pads.has(n) || !pins.some((p) => p.number === n)) throw Error('Повторная или лишняя площадка №' + n)
      pads.add(n)
    }
    for (const pin of pins) if (!pads.has(pin.number)) throw Error('Нет площадки №' + pin.number)
    pkg.name = name
    pkg.footprint = link || name
    const models = all(footprint, 'model')
    if (models.length > 1) throw Error('Несколько 3D-моделей. Выберите одну в KiCad.')
    if (models.length) pkg.model3d = atom(models[0])
  }
  const part = validatePart({
    format: 'polden.part/1',
    marking,
    revision: '1',
    manufacturer: properties.get('Manufacturer') || 'Не указан',
    source,
    license,
    package: pkg,
    sections,
    purpose: properties.get('Description')?.slice(0, 80) || 'Символ KiCad',
    ratings: {
      conditions:
        'KiCad · прямоугольное УГО по секциям. ' +
        (mod === undefined ? 'Площадки не проверены.' : 'Номера площадок сверены.') +
        ' Расчёт, габариты, параметры и замена требуют проверки.',
    },
    behavior: { kind: 'reference', ports: {} },
  })
  return { part, skipped: [...skipped], lineage: [...lineage] }
}

// Pad centres for the board preview. Ignore artwork, file links and 3D models.
export function readPads(text: string) {
  const mod = parse(text, 'footprint')
  const pads = all(mod, 'pad')
    .filter((row) => atom(row) !== '' || atom(row, 2) !== 'np_thru_hole')
    .map((row) => {
      const [at] = all(row, 'at')
      if (!at || all(row, 'at').length !== 1) throw Error('Проверьте координаты площадок')
      const x = Number(atom(at)),
        y = Number(atom(at, 2))
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('Проверьте координаты площадок')
      return { pad: atom(row), x, y }
    })
  if (!pads.length || pads.length > 256) throw Error('Поддерживается от 1 до 256 площадок')
  return { name: atom(mod), pads }
}
