import type { Part, Contact } from './part'

// IBIS 5.1, basic single-ended models. Never resolve a reference or process code.
const ioTypes = new Map<string, Contact['direction']>([
  ['input', 'input'],
  ['output', 'output'],
  ['3-state', 'tristate'],
  ['i/o', 'io'],
])
const supplies = new Map<string, Contact['direction']>([
  ['power', 'power'],
  ['gnd', 'ground'],
  ['nc', 'nc'],
])
type Ramp = { dv: number; ns: number }
type Model = {
  name: string
  kind?: Contact['direction']
  low?: number
  high?: number
  rise?: Ramp
  fall?: Ramp
  load?: number
}
function quantity(token: string, unit: string) {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)([fpnumkM]?)([a-zA-Z]*)$/.exec(token)
  if (!match || (match[3] && match[3].toLowerCase() !== unit.toLowerCase()))
    throw Error('Неверные единицы IBIS · ' + token)
  const scale: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6 }
  const n = Number(match[1]) * (scale[match[2]] ?? 1)
  if (!Number.isFinite(n)) throw Error('Неверное значение IBIS')
  return n
}
function ramp(token: string): Ramp {
  const pair = token.split('/')
  if (pair.length !== 2) throw Error('Ожидается dV/dt')
  const dv = quantity(pair[0], 'V'),
    ns = quantity(pair[1], 's') * 1e9
  if (!(dv > 0 && ns > 0 && Number.isFinite(ns))) throw Error('Неверный фронт IBIS')
  return { dv, ns }
}

export function readIbis(text: string, part: Part) {
  if (text.length > 2 * 1024 * 1024) throw Error('Размер IBIS превышает 2 МиБ')
  const models = new Map<string, Model>()
  const wires = new Map<number, string>()
  const skipped = new Set<string>()
  let version = '',
    component = '',
    block = '',
    current: Model | undefined,
    ended = false,
    hasPins = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('|', 1)[0].trim()
    if (!line) continue
    if (ended) throw Error('Данные после [End]')
    const header = /^\[([^\]]+)\]\s*(.*)$/.exec(line)
    if (header) {
      block = header[1].toLowerCase().replace(/_/g, ' ')
      const name = header[2]
      if (
        /^(external|algorithmic|model selector|comment char|receiver thresholds|model spec|add submodel|diff pin|include|series pin|driver schedule)/.test(
          block,
        )
      )
        throw Error('Неподдерживаемая секция IBIS · ' + block)
      if (block === 'ibis ver') {
        if (version || !/^5\.[01]$/.test(name)) throw Error('Поддерживается IBIS 5.0 или 5.1')
        version = name
      } else if (!version) throw Error('Первым требуется [IBIS Ver]')
      else if (block === 'component') {
        if (component || name !== part.marking) throw Error('Требуется один компонент ' + part.marking)
        component = name
      } else if (block === 'pin') {
        if (!component || hasPins || !/^signal_name\s+model_name(?:\s+R_pin\s+L_pin\s+C_pin)?$/i.test(name))
          throw Error('Проверьте заголовок [Pin]')
        hasPins = true
      } else if (block === 'model') {
        if (!name || models.has(name.toLowerCase()) || supplies.has(name.toLowerCase()))
          throw Error('Неоднозначная модель IBIS · ' + name)
        current = { name }
        models.set(name.toLowerCase(), current)
      } else if (block === 'ramp') {
        if (!current || current.rise || current.fall) throw Error('Проверьте [Ramp]')
      } else if (block === 'end') {
        if (name) throw Error('Данные после [End]')
        ended = true
      } else skipped.add(block)
      continue
    }
    if (block === 'pin') {
      const [id, label, model, ...other] = line.split(/\s+/)
      const pin = part.package.pins.find((p) => String(p.number) === id)
      if (!pin || pin.label !== label || !model || wires.has(pin.number))
        throw Error('Несовпадение или повтор вывода №' + id)
      wires.set(pin.number, model.toLowerCase())
      if (other.length) skipped.add('RLC выводов')
    } else if (current && (block === 'model' || block === 'ramp')) {
      const [key, token, ...extra] = line.replace(/\s+/g, ' ').replace(/ ?= ?/g, ' ').split(' ')
      const k = key.toLowerCase()
      if (block === 'model' && ['model_type', 'vinl', 'vinh'].includes(k)) {
        if (!token || extra.length) throw Error('Проверьте поле ' + key)
        if (k === 'model_type') {
          if (current.kind || !ioTypes.has(token.toLowerCase()))
            throw Error('Проверьте Model_type · ' + token)
          current.kind = ioTypes.get(token.toLowerCase())
        } else {
          const field = k === 'vinl' ? 'low' : 'high'
          if (current[field] !== undefined) throw Error('Повтор порога ' + key)
          current[field] = quantity(token, 'V')
        }
      } else if (block === 'ramp' && ['dv/dt_r', 'dv/dt_f', 'r_load'].includes(k)) {
        const field = k === 'dv/dt_r' ? 'rise' : k === 'dv/dt_f' ? 'fall' : 'load'
        if (!token || current[field] !== undefined) throw Error('Повтор или пропуск ' + key)
        if (field === 'load') {
          current.load = quantity(token, 'Ohm')
          if (current.load <= 0) throw Error('Проверьте R_load')
        } else current[field] = ramp(token)
        if (extra.length) skipped.add('крайние значения Ramp')
      } else skipped.add(key)
    } else if (!block) throw Error('Данные вне секции IBIS')
  }
  if (!ended || wires.size !== part.package.pins.length) throw Error('Требуются все выводы и [End]')
  const lines: string[] = [],
    conditions: string[] = []
  const used = new Set<Model>()
  let low = Infinity,
    high = -Infinity
  for (const pin of part.package.pins) {
    const key = wires.get(pin.number)!
    const model = models.get(key)
    const kind = supplies.get(key) ?? model?.kind
    if (kind !== pin.direction) throw Error('Проверьте направление и модель №' + pin.number + ' · ' + key)
    lines.push(pin.number + ' · ' + pin.label + ' → ' + (model?.name ?? key))
    if (!model || used.has(model)) continue
    used.add(model)
    if (kind === 'io' || kind === 'input') {
      if (model.low === undefined || model.high === undefined || model.low < 0 || model.high <= model.low)
        throw Error('Проверьте Vinl и Vinh · ' + key)
      low = Math.min(low, model.low)
      high = Math.max(high, model.high)
      conditions.push(model.name + ' · Vinl ' + model.low + ' В, Vinh ' + model.high + ' В')
    }
    if (kind !== 'input') {
      if (!model.rise || !model.fall) throw Error('Нужны оба фронта [Ramp] · ' + key)
      const fmt = (r: Ramp) => r.dv + ' В / ' + Number(r.ns.toPrecision(6)) + ' нс'
      conditions.push(
        model.name +
          ' · ↑ ' +
          fmt(model.rise) +
          ', ↓ ' +
          fmt(model.fall) +
          (model.load ? ' при ' + model.load + ' Ом' : ''),
      )
    }
  }
  if (!used.size) throw Error('Нет цифровых моделей IBIS')
  if (used.size !== models.size) skipped.add('неиспользуемые модели')
  return {
    data: {
      ...(Number.isFinite(low) ? { lowInV: low, highInV: high } : {}),
      conditions: 'IBIS ' + version + ' · ' + conditions.join('. '),
    },
    lines,
    skipped: [...skipped],
  }
}
