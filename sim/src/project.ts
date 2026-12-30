import { hdlFormat, verilogFormat, synthesize } from './hdl'
import { timingFields, partFormat, validatePart } from '../../components/part'
import { ports, imageProfile, binding, contactPositions } from './parts'
import { recording, accepts, control, intervals } from './controls'
import { z } from 'zod'
import { resource, resourceLimit, readModel, decode, digest, model, primitive, type Model } from './resources'
import { independent, catalog, retro, retroSize, pinBoard } from './catalog'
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
const formatV6 = formatV5.extend({
  schemaVersion: z.literal(6),
  labels: z.array(format.shape.labels.element.extend({ at: terminal.optional() })).max(200),
  wires: z.array(format.shape.wires.element.extend({ manual: z.literal(true).optional() })).max(2000),
  components: z
    .array(
      formatV2.shape.components.element.extend({ lab: z.literal(true).optional(), firmware: id.optional() }),
    )
    .max(500),
})
export const schemaV6 = z.toJSONSchema(formatV6)
const paragraph = z.string().max(4000).optional()
const formatV7 = formatV6.extend({
  schemaVersion: z.literal(7),
  passport: z
    .strictObject({
      description: paragraph,
      assembly: paragraph,
      startup: paragraph,
      operation: paragraph,
      verification: paragraph,
    })
    .optional(),
  components: z
    .array(
      formatV6.shape.components.element.extend({
        part: partFormat.optional(),
        offsets: z.array(z.strictObject(point)).max(32).optional(),
        fill: z.int().min(0).max(255).optional(),
      }),
    )
    .max(500),
})
export const schemaV7 = z.toJSONSchema(formatV7)
export const partSchema = z.toJSONSchema(partFormat)
const formatV8 = formatV7.extend({ schemaVersion: z.literal(8) })
export const schemaV8 = z.toJSONSchema(formatV8)
export const labelLimit = 4096
const formatV9 = formatV8.extend({
  schemaVersion: z.literal(9),
  labels: z.array(formatV8.shape.labels.element).max(labelLimit),
})
export const schemaV9 = z.toJSONSchema(formatV9)
const formatV10 = formatV9.extend({
  schemaVersion: z.literal(10),
  components: z
    .array(formatV9.shape.components.element.extend({ imageOffset: z.int().min(0).max(524287).optional() }))
    .max(500),
})
export const schemaV10 = z.toJSONSchema(formatV10)
export const minZoom = 0.01
const formatV11 = formatV10.extend({
  schemaVersion: z.literal(11),
  view: formatV10.shape.view.extend({ zoom: z.number().min(minZoom).max(4) }),
})
export const schemaV11 = z.toJSONSchema(formatV11)
const formatV12 = formatV11.extend({
  schemaVersion: z.literal(12),
  components: z.array(formatV11.shape.components.element.extend({ hdl: verilogFormat.optional() })).max(500),
})
export const schemaV12 = z.toJSONSchema(formatV12)
const formatV13 = formatV12.extend({
  schemaVersion: z.literal(13),
  components: z.array(formatV12.shape.components.element.extend({ hdl: hdlFormat.optional() })).max(500),
})
export const schemaV13 = z.toJSONSchema(formatV13)
const formatV14 = formatV13.extend({ schemaVersion: z.literal(14) })
export const schemaV14 = z.toJSONSchema(formatV14)
const formatV15 = formatV14.extend({ schemaVersion: z.literal(15) })
export const schemaV15 = z.toJSONSchema(formatV15)
export type Project = z.infer<typeof formatV15>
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
    schemaVersion: 15,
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
  const formats = [
    format,
    formatV2,
    formatV3,
    formatV4,
    formatV5,
    formatV6,
    formatV7,
    formatV8,
    formatV9,
    formatV10,
    formatV11,
    formatV12,
    formatV13,
    formatV14,
    formatV15,
  ]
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
    schemaVersion: 15,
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
  let expanded = p.components.length + 3 * p.components.filter((c) => c.model === 'SCR').length
  if (expanded > 500) throw new Problem('size', 'После раскрытия тринисторов больше 500 элементов.')
  const ids = new Set<string>(),
    pins = new Set<string>()
  for (const obj of [...p.components, ...p.junctions, ...p.wires, ...p.labels, ...p.probes]) {
    if (ids.has(obj.id)) throw new Problem('duplicate', 'Повторяется идентификатор ' + obj.id, obj.id)
    ids.add(obj.id)
  }
  for (const c of p.components) {
    if (['AVR', 'LCD', 'HEAT', 'PWR', ...retro].includes(c.model) && data.schemaVersion < 6)
      throw new Problem('version', 'Для новых компонентов нужен формат v6.')
    if (c.model === 'HDL') {
      if (!c.hdl || JSON.stringify(synthesize(c.hdl.source, c.hdl.origin)) !== JSON.stringify(c.hdl))
        throw new Problem('hdl', 'Сеть не соответствует исходнику ' + c.id, c.id)
      expanded += c.hdl.gates.length + 3
      if (expanded > 500) throw new Problem('size', 'После синтеза больше 500 элементов.', c.id)
    } else if (c.hdl) throw new Problem('hdl', 'Исходник разрешён только у HDL', c.id)
    if (data.schemaVersion < 10 && needsV10(c))
      throw new Problem('version', 'Для банковой памяти и логики шины нужен формат v10', c.id)
    if (c.imageOffset !== undefined && c.part?.behavior.kind !== 'flash512x8')
      throw new Problem('part', 'Смещение поддерживается для Flash 512К', c.id)
    if (data.schemaVersion < 8 && needsV8(c))
      throw new Problem('version', 'Для этой модели или её временных параметров нужен формат v8', c.id)
    if (c.part) {
      validatePart(c.part)
      if (
        (c.part.behavior.parameters && c.modelResource) ||
        binding[c.part.behavior.kind] !== c.model ||
        c.offsets?.length !== c.part.sections.length
      )
        throw new Problem('part', 'Проверьте привязку детали ' + c.id, c.id)
    } else if (c.offsets || catalog[c.model]?.requiresPart) {
      throw new Problem('part', 'Нет описания детали ' + c.id, c.id)
    }
    if (c.fill !== undefined && c.model !== 'ROM')
      throw new Problem('part', 'Заполнение допустимо для ПЗУ', c.id)
    if (c.model === 'TAP' && data.schemaVersion < 7)
      throw new Problem('version', 'Для разветвителя нужен формат v7')
    if (retro.includes(c.model)) {
      const a = c.params
      if (c.model === 'SCAN') {
        // Projects created with SIM 1.10 used a fixed 312-line raster.
        a.frameLines ??= 312
        if (![312, 320].includes(a.frameLines))
          throw new Problem('parameter', 'Задайте 312 или 320 строк в кадре ' + c.id, c.id)
      }
      if (
        Object.values(a).some((n) => !Number.isInteger(n) || n < 0) ||
        (c.model === 'Z80' && (a.frequency < 1 || a.frequency > 20000000)) ||
        (c.model === 'ZGEN' && (a.frequency < 1 || a.frequency > 20000000 || a.resetCycles > 1000000)) ||
        (c.model === 'ZIO' && (a.port > 254 || a.outputPort > 255)) ||
        (c.model === 'KEY' && a.port > 254) ||
        (c.model === 'TTY' && a.port > 255) ||
        (c.model === 'DEC' &&
          (a.base0 > 65535 || a.base1 > 65535 || a.base0 + a.size0 > 65536 || a.base1 + a.size1 > 65536))
      )
        throw new Problem('parameter', 'Проверьте целые адреса, размеры окон, порт и частоту ' + c.id, c.id)
    }
    if (c.model === 'HEAT') {
      const { ambient, capacity, loss, resistance } = c.params
      if (ambient < 0 || ambient > 60 || capacity < 0.01 || loss < 0.01 || resistance < 1)
        throw new Problem(
          'parameter',
          'Среда 0–60 °C, теплоёмкость и потери от 0,01, сопротивление от 1 Ом',
          c.id,
        )
    }
    if (c.model === 'PICO2' && data.schemaVersion < 15)
      throw new Problem('parameter', 'Pico 2 требует формат 15', c.id)
    if (c.model === 'PICO' && data.schemaVersion < 14)
      throw new Problem('parameter', 'Pico требует формат 14', c.id)
    if (c.model === 'AVR' && (!Number.isInteger(c.params.frequency) || c.params.frequency > 20000000))
      throw new Problem('parameter', 'Укажите целую частоту МК до 20 МГц', c.id)
    if (c.firmware) {
      const profile = imageProfile(c)
      if (
        !profile ||
        !p.resources.some(
          (r) =>
            r.id === c.firmware && r.type === 'image' && r.size + (c.imageOffset ?? 0) <= profile.capacity,
        )
      )
        throw new Problem('resource', 'Проверьте прошивку ' + c.id, c.id)
    }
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
    for (const pin of pinsOf(p, c)) pins.add(c.id + '.' + pin)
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
  for (const label of p.labels)
    if (label.at) {
      exists(label.at)
      if (!/^[\p{L}\p{N}_+./-]{1,32}$/u.test(label.text))
        throw new Problem('label', 'Имя сети должно содержать от 1 до 32 букв, цифр или знаков _ + . / −')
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
    const owner = p.components.find((c) => c.modelResource === r.id || c.firmware === r.id)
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
function needsV8(c: Component) {
  return (
    c.model === 'SCR' ||
    pinBoard.includes(c.model) ||
    !!(
      c.part &&
      Object.entries(c.part.ratings).some(([k, v]) => v !== undefined && Object.hasOwn(timingFields, k))
    )
  )
}
function needsV10(c: Component) {
  return c.model === 'TTL' || c.part?.behavior.kind.endsWith('512x8')
}
export function fileVersion(p: Project) {
  if (p.components.some((c) => c.model === 'PICO2')) return 15
  if (p.components.some((c) => c.model === 'PICO')) return 14
  if (p.components.some((c) => c.hdl?.origin || c.hdl?.synthesis === 'polden-vhdl-1')) return 13
  if (p.components.some((c) => c.hdl)) return 12
  if (p.view.zoom < 0.25) return 11
  if (p.components.some(needsV10)) return 10
  if (p.labels.length > 200) return 9
  if (p.components.some(needsV8)) return 8
  if (p.passport || p.components.some((c) => c.part || c.fill !== undefined || c.model === 'TAP')) return 7
  if (p.labels.some((l) => l.at) || p.wires.some((w) => w.manual)) return 6
  if (p.components.some((c) => c.lab || ['AVR', 'LCD', 'HEAT', 'PWR', ...retro].includes(c.model))) return 6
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
  if (prefix === 'Z80' || prefix === 'ZCPU') prefix = 'CPU'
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
  if (c.part) return ports(c.part)
  return c.model === 'X' ? blockOf(p, c).pins : catalog[c.model].pins
}
export function pinPositions(c: Component, p: Project) {
  if (c.part) return contactPositions(c)
  const pins = pinsOf(p, c)
  return pins.map((pin, index) => {
    let x =
        pins.length === 1 ? (['G', 'PWR'].includes(c.model) ? 0 : 40) : index === pins.length - 1 ? 40 : -40,
      y = pins.length === 3 && index < 2 ? index * 40 - 20 : 0
    if (c.model === 'X') {
      const left = Math.ceil(pins.length / 2)
      const side = index < left
      x = side ? -60 : 60
      y = ((side ? index : index - left) - ((side ? left : pins.length - left) - 1) / 2) * 40
    }
    if (c.model === 'HDL') {
      x = index < 3 ? -60 : 60
      y = index < 3 ? (index - 1) * 40 : (index - 3) * 40 - 60
    } else if (c.model === 'FLOPPY') {
      x = index < 8 ? -160 : 160
      y = (2 * (index % 8) - 7) * 18
    } else if (c.model === 'SCAN') {
      x = index < 18 ? -160 : 160
      y = index < 18 ? (2 * index - 17) * 10 : (index - 27) * 20
    } else if (c.model === 'MATRIX' || c.model === 'KEMP' || c.model === 'AUDIO') {
      x = -retroSize(c.model)[0]
      y = (2 * index + 1 - pins.length) * 10
    } else if (c.model === 'RGB') {
      x = -200
      y = index * 40 - 120
    } else if (c.model === 'ZGEN' || c.model === 'ZIO') {
      x = c.model === 'ZGEN' ? 100 : -220
      y = c.model === 'ZGEN' ? index * 40 - 20 : index * 20 - 200
    } else if (c.model === 'TAP') {
      x = index < 3 ? -100 : 100
      y = index < 3 ? (index - 1) * 40 : (index - 15) * 20
    } else if (retro.includes(c.model)) {
      const left = c.model === 'DEC' ? 2 : ['RAM', 'ROM'].includes(c.model) ? 4 : 3
      x = retroSize(c.model)[0] * (index < left ? -1 : 1)
      y = index < left ? (2 * index - left + 1) * 20 : (2 * (index - left) - pins.length + left + 1) * 20
    } else if (['PICO', 'PICO2'].includes(c.model)) {
      x = index < 14 ? -100 : 100
      y = (index % 14) * 20 - 120
    } else if (c.model === 'AVR') {
      x = index < 12 ? -100 : 100
      y = (index % 12) * 20 - 100
    } else if (c.model === 'HEAT') {
      x = index < 2 ? -120 : 120
      y = index % 2 ? 20 : -20
    } else if (c.model === 'LCD') {
      x = -160
      y = index * 20 - 80
    }
    for (let r = 0; r < c.turn; r++) [x, y] = [-y, x]
    return { key: c.id + '.' + pin, x: c.x + x, y: c.y + y }
  })
}
