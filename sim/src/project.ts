import { z } from 'zod'
import { catalog } from './catalog'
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
export type Project = z.infer<typeof format>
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
    schemaVersion: 1,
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
export function check(data: unknown): Project {
  if (!data || typeof data !== 'object' || !('schemaVersion' in data) || data.schemaVersion !== 1)
    throw new Problem('version', 'Версия проекта не поддерживается. Исходный файл сохранён без изменений.')
  const parsed = format.safeParse(data)
  if (!parsed.success)
    throw new Problem('format', 'Некорректное поле ' + parsed.error.issues[0].path.join('.'))
  const p = parsed.data
  const ids = new Set<string>(),
    pins = new Set<string>()
  for (const obj of [...p.components, ...p.junctions, ...p.wires, ...p.labels, ...p.probes]) {
    if (ids.has(obj.id)) throw new Problem('duplicate', 'Повторяется идентификатор ' + obj.id, obj.id)
    ids.add(obj.id)
  }
  for (const c of p.components) {
    if (!Object.hasOwn(catalog, c.model)) throw new Problem('model', 'Неизвестная модель ' + c.model, c.id)
    const part = catalog[c.model]
    const a = c.params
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
    if (e.source && !p.components.some((c) => c.id === e.source && /^[VI](sin|pulse)?$/.test(c.model)))
      throw new Problem('source', 'Нет источника ' + e.source)
  return p
}
export const maxBytes = 2 * 1024 * 1024
export function open(bytes: ArrayBuffer) {
  if (bytes.byteLength > maxBytes) throw new Problem('size', 'Проект больше 2 МиБ')
  let data
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new Problem('json', 'Ожидается файл проекта JSON в UTF-8')
  }
  return check(data)
}
export function serialize(project: Project) {
  const text = JSON.stringify(check(project))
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
export function pinPositions(c: Component) {
  const pins = catalog[c.model].pins
  return pins.map((pin, index) => {
    let x = pins.length === 1 ? (c.model === 'G' ? 0 : 40) : index === pins.length - 1 ? 40 : -40,
      y = pins.length === 3 && index < 2 ? index * 40 - 20 : 0
    for (let r = 0; r < c.turn; r++) [x, y] = [-y, x]
    return { key: c.id + '.' + pin, x: c.x + x, y: c.y + y }
  })
}
