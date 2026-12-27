import { test } from 'node:test'
import assert from 'node:assert/strict'
import { statistics, edges, nearest, csv, envelope, passband } from '../dist/measure.js'
test('time weighted mean and true RMS for a linear ramp', () => {
  const x = [0, 0.0001, 0.3, 1]
  const { mean, rms } = statistics(x, x, 0, 3)
  assert(Math.abs(mean - 0.5) < 1e-12)
  assert(Math.abs(rms - Math.sqrt(1 / 3)) < 1e-12)
  assert.deepEqual(statistics(x, x, 2, 2), { mean: 0.3, rms: 0.3 })
})
test('rising edges, nearest sample and CSV', () => {
  assert.deepEqual(edges([0, 1, 2, 3], [0, 1, 0, 1], 0.5), [1, 3])
  assert.equal(nearest([0, 1, 2, 3], 0.6), 1)
  assert.equal(
    csv({ x: [0, 1], lines: [{ id: 'A', values: [1, 0.5], unit: 'лог.' }] }, 'с'),
    'X (с),A (лог.)\r\n0,1\r\n1,U',
  )
})
test('subpixel maxima and minima survive display sampling in order', () => {
  assert.deepEqual(
    envelope([0, 1, 2, 3, 4, 5], [0, 1, 5, 0, -1, 0], 0, 5, (t) => t / 10),
    [0, 2, 4, 5],
  )
})
test('half-power crossings stay within the selected band and never extrapolate', () => {
  const x = [1, 10, 100, 1000, 10000]
  const y = [2, 0, Math.SQRT2 * 2, 1, 0]
  const { low, high } = passband(x, y, 2)
  assert(Math.abs(Math.log10(low) - (1 + 1 / Math.SQRT2)) < 1e-10)
  assert(high > 100 && high < 1000)
  assert.deepEqual(passband(x, y, 1), { low: undefined, high: undefined })
  assert.equal(passband(x, y, 0).low, undefined)
  assert.deepEqual(passband(x, [1, 1, 1, 1, 1], 2), { low: undefined, high: undefined })
  assert.equal(passband([1, 2], [Math.SQRT2, 1], 0).high, 2)
})
