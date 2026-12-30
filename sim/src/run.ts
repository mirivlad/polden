import { intervals, type Action } from './controls'
import { Problem, type Project } from './project'
import type { Data, Trace } from './measure'

const limits = { points: 120000, timeout: 20000 }
let sequence = 0

// Each worker owns a single WASM heap. Release it even if the solver cannot yield.
export type Boundary = (data: Data, tick: number, time: number) => Promise<Action | undefined>
export function simulate(
  snapshot: Project,
  revision: number,
  signal: AbortSignal,
  boundary?: Boundary,
  state?: Record<string, number>,
) {
  const runId = ++sequence
  return new Promise<Data>((resolve, reject) => {
    signal.throwIfAborted()
    const job = new Worker(new URL('worker.js', import.meta.url))
    let result: Data | undefined
    let offset = 0
    let finished = false
    const cancel = () => finish(new DOMException('Расчёт остановлен', 'AbortError'))
    let tick = 0
    const timeout = () => setTimeout(() => finish(new Error('Превышено время расчёта')), limits.timeout)
    let timer = timeout()
    function finish(error?: Error) {
      if (finished) return
      finished = true
      job.onmessage = null
      job.onerror = null
      job.onmessageerror = null
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      job.terminate()
      if (error) reject(error)
      else if (!result || offset !== result.x.length) reject(new Error('Неполный результат'))
      else resolve(result)
    }
    signal.addEventListener('abort', cancel, { once: true })
    job.onerror = (e) => finish(new Error(e.message || 'Ошибка загрузки движка'))
    job.onmessageerror = () => finish(new Error('Не удалось прочитать результат'))
    job.onmessage = async ({ data }) => {
      if (data.runId !== runId || data.revision !== revision || data.protocol !== 1) return
      try {
        switch (data.type) {
          case 'failed':
            finish(new Problem(data.code, data.message, data.target))
            return
          case 'boundary': {
            if (
              !boundary ||
              !result ||
              offset !== result.x.length ||
              data.tick !== ++tick ||
              data.tick >= intervals ||
              data.time !== result.x.at(-1)
            )
              throw Error('Неверная граница расчёта')
            clearTimeout(timer)
            const action = await boundary(result, tick, data.time)
            if (finished) return
            result = undefined
            offset = 0
            timer = timeout()
            job.postMessage({ protocol: 1, type: 'continue', runId, revision, tick, action })
            return
          }
          case 'done':
            if (boundary && tick !== intervals - 1) throw Error('Пропущена граница расчёта')
            finish()
            return
          case 'events':
            if (result) result.events = data.events
            return
          case 'samples': {
            if (data.total > limits.points || offset !== data.offset || !data.x.length)
              throw Error('Неверный блок данных')
            result ??= {
              x: new Float64Array(data.total),
              lines: data.lines.map(({ id, unit }: Trace) => ({
                id,
                unit,
                values: new Float64Array(data.total),
              })),
              events: [],
            }
            result.x.set(data.x, offset)
            for (const [i, l] of result.lines.entries()) {
              const channel = data.lines[i]
              if (channel.id !== l.id || channel.values.length !== data.x.length)
                throw Error('Неполный канал')
              l.values.set(channel.values, offset)
            }
            offset += data.x.length
            return
          }
          default:
            throw Error('Неизвестный ответ движка')
        }
      } catch (e) {
        finish(e as Error)
      }
    }
    try {
      job.postMessage({
        protocol: 1,
        type: boundary ? 'live' : 'run',
        runId,
        revision,
        snapshot,
        state,
        experiment: 0,
        limits,
      })
    } catch (e) {
      finish(e as Error)
    }
  })
}
