import { recording, accepts, control, intervals } from './controls'
import { z } from 'zod'
import { resource, resourceLimit, readModel, decode, digest, model, primitive, type Model } from './resources'
import { independent, catalog } from './catalog'
declare const ENGINE: string, MODELS: string
export const build = { engine: 'ngspice-46', sha256: ENGINE, library: 'polden-1', modelsSha256: MODELS }
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/)
const point = { x: z.number().min(-10000).max(10000), y: z.number().min(-10000).max(10000) }
const terminal = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}(\.[a-z][a-z0-9]*)?$/)
const component = z.strictObject({
  id,
  model: id,
  ...point,
  turn: z.int().min(0).max(3),
  params: z.record(id, z.number().min(-1e12).max(1e12)),
})
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const experiment = z.strictObject({
  mode: z.enum(['op', 'tran', 'dc', 'ac']),
  step: z.number().positive(),
  stop: z.number().positive(),
  start: z.number(),
  source: id.nullable(),
})
export const format = z.strictObject({
  schemaVersion: z.literal(1),
  title: z.string().trim().min(1).max(100),
  models: z.strictObject({ engine: id, sha256: hash, library: id, modelsSha256: hash }),
  components: z.array(component).max(500),
  junctions: z.array(z.strictObject({ id, ...point })).max(1000),
  wires: z
    .array(z.strictObject({ id, a: terminal, b: terminal, bends: z.array(z.strictObject(point)).max(32) }))
    .max(2000),
  labels: z.array(z.strictObject({ id, text: z.string().max(120), ...point })).max(200),
  probes: z
    .array(
      z.strictObject({
        id,
        at: terminal,
        reference: terminal.nullable(),
        quantity: z.enum(['V', 'A', 'logic']),
      }),
    )
    .max(12),
  experiments: z.array(experiment).min(1).max(16),
  view: z.strictObject({ ...point, zoom: z.number().min(0.25).max(4) }),
})
export const schema = z.toJSONSchema(format)
const formatV2 = format.extend({
  schemaVersion: z.literal(2),
  components: z.array(component.extend({ modelResource: id.optional() })).max(500),
  resources: z.array(resource).max(64),
})
export const schemaV2 = z.toJSONSchema(formatV2)
const formatV3 = formatV2.extend({ schemaVersion: z.literal(3) })
export const schemaV3 = z.toJSONSchema(formatV3)
const variant = z.strictObject({
  name: z.string().trim().min(1).max(48),
  values: z.record(id, z.number().min(-1e12).max(1e12)),
})
const formatV4 = formatV3.extend({
  schemaVersion: z.literal(4),
  variants: z.array(variant).max(32).optional(),
})
export const schemaV4 = z.toJSONSchema(formatV4)
export type Variant = z.infer<typeof variant>
const formatV5 = formatV4.extend({ schemaVersion: z.literal(5), recording: recording.optional() })
export const schemaV5 = z.toJSONSchema(formatV5)
export const modelSchema = z.toJSONSchema(primitive)
export const blockSchema = z.toJSONSchema(model)
export type Project = z.infer<typeof formatV5>
export type Component = Project['components'][number]
export type Point = { x: number; y: number }
export class Problem extends Error {
  constructor(
    public code: string,
    message: string,
    public target = '',
  ) {
    super(message)
  }
}
export function blank(title = 'Без названия'): Project {
  return {
    schemaVersion: 5,
    resources: [],
    title,
    models: { ...build },
    components: [],
    junctions: [],
    wires: [],
    labels: [],
    probes: [],
    experiments: [{ mode: 'op', step: 1e-6, stop: 0.005, start: 0, source: null }],
    view: { x: 0, y: 0, zoom: 1 },
  }
}
// The first entry is active, including in files saved by earlier versions.
export function selectMode(p: Project, mode: Project['experiments'][number]['mode']) {
  const index = p.experiments.findIndex((e) => e.mode === mode)
  if (index >= 0) {
    const [saved] = p.experiments.splice(index, 1)
    p.experiments.unshift(saved)
    return
  }
  if (p.experiments.length === 16)
    throw new Problem('limit', 'В проекте уже 16 расчётов. Можно выбрать один из сохранённых режимов.')
  const [start, stop, step] =
    mode === 'dc' ? [0, 5, 0.05] : mode === 'ac' ? [1, 100000, 40] : [0, 0.005, 1e-6]
  p.experiments.unshift({ mode, start, stop, step, source: null })
}
export function check(data: unknown): Project {
  const formats = [format, formatV2, formatV3, formatV4, formatV5]
  if (
    !data ||
    typeof data !== 'object' ||
    !('schemaVersion' in data) ||
    typeof data.schemaVersion !== 'number' ||
    !Number.isInteger(data.schemaVersion) ||
    data.schemaVersion < 1 ||
    data.schemaVersion > formats.length
  )
    throw new Problem('version', 'Версия проекта не поддерживается. Исходный файл сохранён без изменений.')
  const parsed = formats[data.schemaVersion - 1].safeParse(data)
  if (!parsed.success) {
    const path = parsed.error.issues[0].path
    if (path[0] === 'resources' && data.schemaVersion !== 1) {
      // A broken manifest can still identify the component that needs this file.
      const fields = z
        .object({
          components: z.array(z.object({ id, modelResource: id.optional() })).max(500),
          resources: z.array(z.object({ id, name: z.string().max(120) })).max(64),
        })
        .safeParse(data)
      if (fields.success && typeof path[1] === 'number') {
        const r = fields.data.resources[path[1]]
        const owner = fields.data.components.find((c) => c.modelResource === r.id)
        throw new Problem('resource', (owner ? owner.id + ' — ' : '') + 'проверьте вложение «' + r.name + '»')
      }
    }
    throw new Problem('format', 'Некорректное поле ' + path.join('.'))
  }
  const p: Project = {
    ...parsed.data,
    schemaVersion: 5,
    resources: parsed.data.schemaVersion === 1 ? [] : parsed.data.resources,
  }
  const files = new Set<string>()
  const hashes = new Set<string>()
  let total = 0
  for (const r of p.resources) {
    total += r.size
    if (total > resourceLimit) throw new Problem('size', 'Вложения занимают больше 1 МиБ')
    if (files.has(r.id) || hashes.has(r.sha256))
      throw new Problem('duplicate', 'Повторяется вложение «' + r.name + '»')
    if (!r.name.toLowerCase().endsWith(r.type === 'model' ? '.json' : '.bin'))
      throw new Problem('resource', 'Неверное расширение файла «' + r.name + '»')
    files.add(r.id)
    hashes.add(r.sha256)
  }
  const models = new Map<string, Model>()
  for (const r of p.resources)
    if (r.type === 'model') {
      const m = readModel(r)
      if (m.type === 'SUBCKT' && data.schemaVersion < 3)
        throw new Problem('version', 'Для подсхем нужен формат v3.')
      models.set(r.id, m)
    }
  let expanded = p.components.length
  const ids = new Set<string>(),
    pins = new Set<string>()
  for (const obj of [...p.components, ...p.junctions, ...p.wires, ...p.labels, ...p.probes]) {
    if (ids.has(obj.id)) throw new Problem('duplicate', 'Повторяется идентификатор ' + obj.id, obj.id)
    ids.add(obj.id)
  }
  for (const c of p.components) {
    if (c.model === 'X') {
      const m = c.modelResource && models.get(c.modelResource)
      if (!m || m.type !== 'SUBCKT') throw new Problem('resource', c.id + ' — нет подсхемы', c.id)
      expanded += m.parts.length - 1
      if (expanded > 500) throw new Problem('size', 'После раскрытия подсхем больше 500 элементов.', c.id)
      if (Object.keys(c.params).length !== m.parts.length || m.parts.some((part) => !(c.params[part.id] > 0)))
        throw new Problem('parameter', 'Проверьте номиналы подсхемы ' + c.id, c.id)
      for (const pin of m.pins) pins.add(c.id + '.' + pin)
      continue
    }
    if (!Object.hasOwn(catalog, c.model)) throw new Problem('model', 'Неизвестная модель ' + c.model, c.id)
    if (c.modelResource) {
      const expected = c.model === 'Q' ? 'NPN' : ['D', 'LED'].includes(c.model) ? 'D' : null
      if (!files.has(c.modelResource))
        throw new Problem('resource', c.id + ' — нет модели ' + c.modelResource, c.id)
      if (models.get(c.modelResource)?.type !== expected)
        throw new Problem('resource', c.id + ' — несовместимая модель ' + c.modelResource, c.id)
    }
    if (['BTN', 'POT', 'SENSOR'].includes(c.model) && data.schemaVersion < 5)
      throw new Problem('version', 'Для новых органов управления нужен формат v5.')
    const part = catalog[c.model]
    const a = c.params
    const input = control(c)
    if ((input && !accepts(c, input.value)) || (c.model === 'POT' && a.value <= 0))
      throw new Problem('parameter', 'Проверьте диапазон и значение ' + c.id, c.id)
    if (
      (a.level !== undefined && ![0, 1].includes(a.level)) ||
      a.delay <= 0 ||
      a.resistance <= 0 ||
      a.start < 0
    )
      throw new Problem('parameter', 'Проверьте параметры ' + c.id, c.id)
    if (
      a.frequency <= 0 ||
      a.edge <= 0 ||
      a.duty <= 0 ||
      a.duty >= 100 ||
      (a.closed !== undefined && ![0, 1].includes(a.closed))
    )
      throw new Problem('parameter', 'Недопустимый параметр ' + c.id, c.id)
    if (
      Object.keys(part.defaults).sort().join() !== Object.keys(c.params).sort().join() ||
      (['R', 'L', 'C'].includes(c.model) && c.params.value <= 0)
    )
      throw new Problem('parameter', 'Проверьте параметры ' + c.id, c.id)
    for (const pin of part.pins) pins.add(c.id + '.' + pin)
  }
  if (p.recording) {
    let last = 0
    const { duration, actions } = p.recording
    for (const a of actions) {
      const c = p.components.find((c) => c.id === a.id)
      if (
        !c ||
        !accepts(c, a.value) ||
        a.tick <= last ||
        Math.abs(a.time - (duration * a.tick) / intervals) > duration * 1e-8
      )
        throw new Problem('recording', 'Проверьте журнал действий для ' + a.id + '.')
      last = a.tick
    }
  }
  if (p.variants) {
    const names = new Set<string>()
    const parts = new Map(p.components.map((c) => [c.id, c]))
    for (const { name, values } of p.variants) {
      if (names.has(name)) throw new Problem('variant', 'Повтор названия варианта «' + name + '».')
      names.add(name)
      if (!Object.keys(values).length) throw new Problem('variant', 'Укажите хотя бы один номинал.')
      for (const [id, value] of Object.entries(values)) {
        const part = parts.get(id)
        if (!part || !canVary(part) || (['R', 'L', 'C'].includes(part.model) && value <= 0))
          throw new Problem('variant', 'Проверьте ' + id + ' в варианте «' + name + '».')
      }
    }
  }
  for (const j of p.junctions) pins.add(j.id)
  function exists(key: string) {
    if (!pins.has(key)) throw new Problem('terminal', 'Не найден вывод ' + key, key)
  }
  for (const w of p.wires) {
    exists(w.a)
    exists(w.b)
    if (w.a === w.b) throw new Problem('wire', 'Оба конца на одном выводе', w.id)
  }
  for (const probe of p.probes) {
    exists(probe.at)
    if (probe.reference) {
      exists(probe.reference)
      if (probe.quantity !== 'V') throw new Problem('probe', 'Опорный вывод применяется только к напряжению')
    }
  }
  for (const e of p.experiments)
    if (e.source && !p.components.some((c) => c.id === e.source && independent(c.model)))
      throw new Problem('source', 'Нет источника ' + e.source)
  return p
}
export const maxBytes = 2 * 1024 * 1024
// Verify untrusted files and Worker snapshots. Ordinary edits reuse already checked bytes.
export async function verified(data: unknown) {
  const p = check(data)
  for (const r of p.resources) {
    const owner = p.components.find((c) => c.modelResource === r.id)
    if ((await digest(decode(r))) !== r.sha256)
      throw new Problem(
        'resource',
        (owner ? owner.id + ' — ' : '') + 'не совпадает SHA-256 файла «' + r.name + '»',
      )
  }
  return p
}
export async function open(bytes: ArrayBuffer) {
  if (bytes.byteLength > maxBytes) throw new Problem('size', 'Проект больше 2 МиБ')
  let data
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new Problem('json', 'Ожидается файл проекта JSON в UTF-8')
  }
  return verified(data)
}
export function serialize(project: Project) {
  return serializeChecked(check(project))
}
export function canVary(c: Component) {
  return ['R', 'L', 'C', 'V', 'I', 'Vsin', 'Isin', 'Vpulse', 'Ipulse'].includes(c.model)
}
export function withVariant(p: Project, variant: Variant): Project {
  const components = p.components.map((c) =>
    Object.hasOwn(variant.values, c.id) ? { ...c, params: { ...c.params, value: variant.values[c.id] } } : c,
  )
  return check({ ...p, components })
}
export function fileVersion(p: Project) {
  if (p.recording || p.components.some((c) => ['BTN', 'POT', 'SENSOR'].includes(c.model))) return 5
  if (p.variants?.length) return 4
  if (!p.resources.length) return 1
  return p.resources.some((r) => r.type === 'model' && readModel(r).type === 'SUBCKT') ? 3 : 2
}
export function serializeChecked(project: Project) {
  const { resources, variants, ...p } = project
  const schemaVersion = fileVersion(project)
  const text = JSON.stringify({
    ...p,
    schemaVersion,
    resources: schemaVersion > 1 ? resources : undefined,
    variants: schemaVersion >= 4 ? variants : undefined,
  })
  if (new TextEncoder().encode(text).length > maxBytes) throw new Problem('size', 'Проект больше 2 МиБ')
  return text
}
export function next(p: Project, prefix: string) {
  const ids = new Set(
    [...p.components, ...p.junctions, ...p.wires, ...p.labels, ...p.probes].map((x) => x.id),
  )
  let i = 1
  while (ids.has(prefix + i)) i++
  return prefix + i
}
export function blockOf(p: Project, c: Component) {
  const r = p.resources.find((r) => r.id === c.modelResource)
  const m = r && readModel(r)
  if (m?.type !== 'SUBCKT') throw new Problem('resource', 'Нет подсхемы ' + c.id, c.id)
  return m
}
export function pinsOf(p: Project, c: Component) {
  return c.model === 'X' ? blockOf(p, c).pins : catalog[c.model].pins
}
export function pinPositions(c: Component, p: Project) {
  const pins = pinsOf(p, c)
  return pins.map((pin, index) => {
    let x = pins.length === 1 ? (c.model === 'G' ? 0 : 40) : index === pins.length - 1 ? 40 : -40,
      y = pins.length === 3 && index < 2 ? index * 40 - 20 : 0
    if (c.model === 'X') {
      const left = Math.ceil(pins.length / 2)
      const side = index < left
      x = side ? -60 : 60
      y = ((side ? index : index - left) - ((side ? left : pins.length - left) - 1) / 2) * 40
    }
    for (let r = 0; r < c.turn; r++) [x, y] = [-y, x]
    return { key: c.id + '.' + pin, x: c.x + x, y: c.y + y }
  })
}
