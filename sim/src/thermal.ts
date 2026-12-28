import type { Component } from './project'

// Ideal 5 V switch, one isothermal mass. Between events the power and ambient
// temperature are constant, so the first-order heat balance has an exact solution.
export function heater(part: Component, hz: number, maxStep: number) {
  const { loss, capacity, resistance } = part.params
  let edge: { cycle: number; temperature: number; power: number } | undefined
  let ambient = part.params.ambient
  let temperature = ambient
  let cycle = 0,
    power = 0,
    fault = false
  if (!(maxStep > 0 && maxStep <= 0.005)) throw Error('Шаг тепловой модели должен быть до 5 мс')
  const limit = Math.max(1, Math.floor(maxStep * hz))
  function advance(to: number) {
    if (!Number.isSafeInteger(to) || to < cycle) throw Error('Неверное время тепловой модели')
    while (cycle < to) {
      const ticks = Math.min(limit, to - cycle)
      const delta = ambient + power / loss - temperature
      temperature -= delta * Math.expm1((-loss * ticks) / (capacity * hz))
      cycle += ticks
    }
  }
  function voltage() {
    return fault ? 0 : Math.min(5, Math.max(0, 0.5 + 0.04 * temperature))
  }
  return {
    advance,
    voltage,
    drive(to: number, on: boolean) {
      advance(to)
      if (on === power > 0) return
      power = on ? 25 / resistance : 0
      edge = { cycle, temperature, power }
    },
    change(to: number, id: string, value: number) {
      advance(to)
      if (id === part.id + '.fault') fault = !!value
      if (id === part.id + '.ambient' && value >= 0 && value <= 60) ambient = value
    },
    state(to: number) {
      advance(to)
      return { id: part.id, temperature, ambient, power, voltage: voltage(), fault, edge }
    },
  }
}
