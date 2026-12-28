import type { Behavior } from './part'

// A released output contributes no drive. A floating input stays unknown until used.
export const Z = -1
export const binary = {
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
    case 'reg174':
      return 6
    case 'reg374':
      return 8
    default:
      return 0
  }
}
