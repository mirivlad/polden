import type { Behavior } from './part'

// A released output contributes no drive. A floating input stays unknown until used.
export const Z = -1
export const binary = {
  xor2x4: (a: number, b: number) => a ^ b,
  and2x4: (a: number, b: number) => a & b,
  nand2x4: (a: number, b: number) => 1 ^ (a & b),
  or2x4: (a: number, b: number) => a | b,
  nor2x4: (a: number, b: number) => 1 ^ (a | b),
}
export function multiplex(enable: number, select: number, a: number, b: number) {
  return enable !== 0 || select === Z ? Z : select ? b : a
}
export function driveLine(previous: string, driver: string) {
  if (previous) throw Error('Конфликт выходов ' + previous + ' и ' + driver)
  return driver
}
export function flip(q: number, previous: number, clock: number, d: number, clear = 1, preset = 1) {
  if (!clear && !preset) throw Error('Одновременно активны /PRE и /CLR')
  if (!clear) return 0
  if (!preset) return 1
  return previous === 0 && clock === 1 ? d : q
}
export function registerBits(kind: Behavior) {
  switch (kind) {
    case 'dff74':
      return 2
    case 'reg175':
      return 4
    case 'reg174':
      return 6
    case 'reg374':
      return 8
    default:
      return 0
  }
}

export function mux153(enable: number, a: number, b: number, d0: number, d1: number, d2: number, d3: number) {
  if (enable === 1) return 0
  if (enable === Z || a === Z || b === Z) return Z
  return b ? (a ? d3 : d2) : a ? d1 : d0
}
export function nand8(...inputs: number[]) {
  return inputs.includes(0) ? 1 : inputs.includes(Z) ? Z : 0
}

export type CounterKind = 'count93' | 'count193' | 'count161'
export function isCounter(kind?: Behavior): kind is CounterKind {
  return kind === 'count93' || kind === 'count193' || kind === 'count161'
}

// One simultaneous transition. The caller settles feedback (including QA → CKB)
// after committing every package, so shared clocks always see the previous Q.
export function count(kind: CounterKind, q: number, prev: number, input: (role: string) => number) {
  const parallel = () => input('d0') | (input('d1') << 1) | (input('d2') << 2) | (input('d3') << 3)
  if (kind === 'count93') {
    const clock = input('cka') | (input('ckb') << 1)
    const falling = prev < 0 ? 0 : prev & ~clock
    const next = input('r1') && input('r2') ? 0 : ((q ^ (falling & 1)) + (falling & 2)) & 15
    return { clock, next }
  }
  if (kind === 'count161') {
    const clock = input('clk')
    const rising = prev === 0 && clock
    const next = !input('clr')
      ? 0
      : !rising
        ? q
        : !input('load')
          ? parallel()
          : (q + (input('enp') & input('ent'))) & 15
    return { clock, next }
  }
  const clock = input('up') | (input('down') << 1)
  const rising = prev < 0 ? 0 : clock & ~prev
  if (input('reset')) return { clock, next: 0 }
  if (!input('load')) return { clock, next: parallel() }
  if (clock === 0 || rising === 3) throw Error('Для счёта второй вход UP или DOWN должен быть равен 1')
  return { clock, next: (q + (rising === 1 ? 1 : rising === 2 ? -1 : 0)) & 15 }
}
