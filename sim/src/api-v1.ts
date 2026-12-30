import { z } from 'zod'
import { build, open, type Project, check as validate } from './project'
import { poweredModel, retro, catalog } from './catalog'
import { erc } from './circuit'
import { simulate } from './run'
import { recording } from './controls'
import type { Frame } from './avr'
import type { PicoFrame } from './pico'
import type { RetroFrame } from './z80'
import type { Data } from './measure'

export const version = 'polden.sim/1'
const action = z.strictObject({
  block: z.int().min(1).max(256),
  id: z.string().min(1).max(64),
  value: z.number().finite(),
})
const program = z.strictObject({
  blocks: z.int().min(1).max(256),
  actions: z.array(action).max(256).default([]),
})
type Program = z.input<typeof program>
type Snapshot = Frame | PicoFrame | RetroFrame
function kind(p: Project) {
  if (p.components.some((c) => poweredModel(c) && retro.includes(c.model))) return 'z80'
  return p.components.some(poweredModel) ? 'mcu' : 'ngspice'
}
function current(p: Project) {
  return (
    p.models.engine === build.engine &&
    p.models.library === build.library &&
    p.models.modelsSha256 === build.modelsSha256 &&
    p.models.sha256 === build.sha256
  )
}
export async function check(bytes: ArrayBuffer) {
  const p = await open(bytes)
  return {
    version,
    title: p.title,
    engine: kind(p),
    current: current(p),
    components: p.components.length,
    issues: erc(p).map(({ code, message, target }) => ({ code, message, target })),
  }
}
function validInput(p: Project, a: z.infer<typeof action>, z80: boolean) {
  const [id, channel, ...extra] = a.id.split('.')
  const c = p.components.find((c) => c.id === id)
  if (!c || extra.length) return false
  const bit = a.value === 0 || a.value === 1
  if (z80) {
    if (c.model === 'KEY')
      return channel === undefined && Number.isInteger(a.value) && a.value >= 0 && a.value < 256
    const count = c.model === 'MATRIX' ? 40 : c.model === 'KEMP' ? catalog.KEMP.pins.length : 0
    return bit && Number(channel) < count && /^(0|[1-9]\d?)$/.test(channel)
  }
  if (c.model === 'HEAT')
    return channel === 'fault' ? bit : channel === 'ambient' && a.value >= 0 && a.value <= 60
  return bit && channel === undefined && ['IN', 'BTN'].includes(c.model)
}
function sample(f: Snapshot) {
  const common = { cycles: f.cycles, time: f.cycles / f.hz, pc: f.pc }
  return 'terminals' in f
    ? { ...common, halted: f.halted, bus: f.bus, terminals: f.terminals, trace: f.trace }
    : {
        ...common,
        heat: f.heat,
        sample: f.sample,
        levels: f.levels,
        screens: f.screens,
        serial: f.serial,
        trace: f.trace,
      }
}
async function digital(p: Project, request: Program, signal: AbortSignal) {
  const { blocks, actions } = program.parse(request),
    z80 = kind(p) === 'z80'
  const inputs = new Map<number, z.infer<typeof action>>()
  for (const a of actions) {
    if (a.block > blocks || inputs.has(a.block) || !validInput(p, a, z80))
      throw Error('Проверьте действие в блоке ' + a.block + ' · ' + a.id)
    inputs.set(a.block, a)
  }
  signal.throwIfAborted()
  const worker = new Worker(new URL(z80 ? 'z80-worker.js' : 'avr-worker.js', import.meta.url), {
    type: 'module',
  })
  let abort: () => void
  const frames: ReturnType<typeof sample>[] = []
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.onerror = worker.onmessageerror = () => reject(Error('Ошибка обмена с моделью'))
      worker.onmessage = ({ data }) => {
        if (data.error) return reject(Error(data.error))
        const n = frames.push(sample(data.frame))
        if (n > blocks) return resolve()
        worker.postMessage({ input: inputs.get(n) })
      }
      worker.postMessage({ project: p })
    })
    return { engine: z80 ? ('z80' as const) : ('mcu' as const), frames }
  } finally {
    signal.removeEventListener('abort', abort!)
    worker.terminate()
  }
}
type Result = Awaited<ReturnType<typeof digital>> | { engine: 'ngspice'; data: Data }
async function execute(bytes: ArrayBuffer, request: unknown, replay: boolean, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(30000)
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout
  stop.throwIfAborted()
  const p = await open(bytes)
  if (!current(p)) throw Error('Модели изменились. Проверьте проект и пересохраните его в СИМ.')
  let result: Result
  if (kind(p) === 'ngspice') {
    const log = replay ? recording.parse(request ?? p.recording) : undefined
    if (!replay && request !== undefined) throw Error('Параметры расчёта задаются в проекте')
    if (log) {
      if (log.duration !== p.experiments[0].stop)
        throw Error('Длительность журнала не совпадает с экспериментом')
      validate({ ...p, recording: log })
    }
    const data = await simulate(
      p,
      0,
      stop,
      log ? async (_, tick) => log.actions.find((a) => a.tick === tick) : undefined,
    )
    result = { engine: 'ngspice', data }
  } else result = await digital(p, program.parse(request ?? (replay ? undefined : { blocks: 1 })), stop)
  const count = result.engine === 'ngspice' ? result.data.x.length : result.frames.length
  return {
    version,
    engine: result.engine,
    count,
    read: (offset = 0, limit = 64) => read(result, offset, limit),
  }
}
function read(result: Result, offset: number, limit: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 512)
    throw Error('Запросите от 1 до 512 отсчётов')
  const end = offset + limit
  if (result.engine !== 'ngspice') return { frames: structuredClone(result.frames.slice(offset, end)) }
  const { x, lines, events } = result.data
  // Event steps are physical times. Use half-open windows so pagination never duplicates an edge.
  const from = offset === 0 ? -Infinity : (x[offset] ?? Infinity)
  const to = x[end] ?? Infinity
  return {
    x: Array.from(x.subarray(offset, end)),
    lines: lines.map(({ id, unit, values }) => ({
      id,
      unit,
      values: Array.from(values.subarray(offset, end)),
    })),
    events: events.map(({ name, points }) => ({
      name,
      points: points.filter((p) => p.step >= from && p.step < to).map((p) => ({ ...p })),
    })),
  }
}
export function run(bytes: ArrayBuffer, request?: { blocks: number }, signal?: AbortSignal) {
  if (request !== undefined) z.strictObject({ blocks: z.int().min(1).max(256) }).parse(request)
  return execute(bytes, request, false, signal)
}
export function replay(
  bytes: ArrayBuffer,
  request?: Program | z.infer<typeof recording>,
  signal?: AbortSignal,
) {
  return execute(bytes, request, true, signal)
}
