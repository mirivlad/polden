import { simulate } from './run'
import { control } from './controls'
import { next, pinsOf, type Project } from './project'
import { digital } from './catalog'

// Each transient has a fresh heap. Only component state and oscillator phase cross the boundary.
export function powerBlock(project: Project) {
  const p = structuredClone(project)
  const e = p.experiments[0]
  const generator = p.components.find((c) => c.lab && c.model === 'Vsin')
  const originalStep = e.step
  e.stop = Math.max(0.0001, Math.min(0.005, e.step * 5000))
  e.step = Math.max(e.step, e.stop / 5000)
  const state: Record<string, number> = Object.create(null)
  let time = 0
  if (!p.probes.length) {
    const c = p.components.find((c) => c.model !== 'G')
    if (c) {
      const pin = pinsOf(p, c)[0]
      p.probes.push({
        id: next(p, 'Probe'),
        at: c.id + '.' + pin,
        quantity: digital(c.model, pin) ? 'logic' : 'V',
        reference: null,
      })
    }
  }
  return async (signal: AbortSignal, input?: { id: string; value: number }) => {
    if (input) {
      const c = p.components.find((c) => c.id === input.id)!
      const key: Record<string, string> = {
        Vsin: 'frequency',
        V: 'value',
        R: 'value',
        POT: 'position',
        SENSOR: 'value',
        S: 'closed',
      }
      if (key[c.model]) c.params[key[c.model]] = input.value
      else state['next:' + c.id] = input.value
    }
    if (generator) {
      const f = generator.params.frequency
      e.stop = Math.max(1 / f, Math.min(0.005, 10 / f))
      e.step = Math.max(e.stop / 5000, Math.min(originalStep, 1 / (f * 128)))
    }
    const data = await simulate(p, 0, signal, undefined, state)
    for (const c of p.components) {
      if (c.model.endsWith('sin')) state[c.id] = ((state[c.id] ?? 0) + e.stop * c.params.frequency) % 1
      if (['IN', 'BTN'].includes(c.model)) state[c.id] = state['next:' + c.id] ?? control(c)!.value
    }
    data.lines = data.lines.filter((line) => {
      if (!line.id.startsWith('@state:')) return true
      state[line.id.slice(7)] = line.values.at(-1)!
      return false
    })
    for (let i = 0; i < data.x.length; i++) data.x[i] += time
    for (const event of data.events) for (const point of event.points) point.step += time
    time += e.stop
    state['@time'] = time
    return data
  }
}
