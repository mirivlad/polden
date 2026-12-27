import { z } from 'zod'
import type { Component } from './project'

// Fixed model-time boundaries. The browser only controls how long to wait between them.
export const intervals = 120
export const action = z.strictObject({
  tick: z
    .int()
    .min(1)
    .max(intervals - 1),
  time: z.number().positive(),
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/),
  value: z.number().min(-1e12).max(1e12),
})
export type Action = z.infer<typeof action>
export const recording = z.strictObject({
  duration: z.number().positive(),
  actions: z
    .array(action)
    .min(1)
    .max(intervals - 1),
})
export type Recording = z.infer<typeof recording>

export function control(c: Component) {
  const p = c.params
  switch (c.model) {
    case 'BTN':
      return { value: 0, min: 0, max: 1, unit: '' }
    case 'S':
      return { value: p.closed, min: 0, max: 1, unit: '' }
    case 'IN':
      return { value: p.level, min: 0, max: 1, unit: '' }
    case 'POT':
      return { value: p.position, min: 0, max: 100, unit: '%' }
    case 'SENSOR':
      return { value: p.value, min: p.low, max: p.high, unit: 'В' }
  }
}

export function accepts(c: Component, value: number) {
  const range = control(c)
  return (
    range &&
    range.min < range.max &&
    value >= range.min &&
    value <= range.max &&
    (range.unit !== '' || value === 0 || value === 1)
  )
}

export function resistances(total: number, position: number) {
  const lower = total * Math.max(1e-6, Math.min(1 - 1e-6, position / 100))
  return [total - lower, lower]
}

export function switchResistance(value: number) {
  return value ? 0.001 : 1e12
}
