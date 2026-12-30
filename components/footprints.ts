// Nominal contact centres in mm, seen from the component side. No body or copper geometry.
export type Footprint = {
  family: string
  library: string
  name: string
  pads: { pad: string; x: number; y: number }[]
}
export const footprints: Footprint[] = []
function add(family: string, library: string, name: string, count: number, at: (i: number) => number[]) {
  const pads = Array.from({ length: count }, (_, i) => {
    const [x, y] = at(i)
    return { pad: String(i + 1), x: +x.toFixed(4), y: +y.toFixed(4) }
  })
  footprints.push({ family, library, name, pads })
}
const dip: [number, number[]][] = [
  [7.62, [4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32]],
  [10.16, [4, 6, 8, 10, 12, 14, 16, 22, 24]],
  [15.24, [24, 26, 28, 32, 40, 42, 48, 64]],
  [22.86, [64]],
  [25.4, [40, 64]],
]
for (const [width, counts] of dip)
  for (const n of counts)
    add('Микросхемы DIP', 'Package_DIP', 'DIP-' + n + '_W' + width + 'mm', n, (i) =>
      i < n / 2 ? [0, 2.54 * i] : [width, 2.54 * (n - 1 - i)],
    )
for (const step of [2.54, 2, 1.27, 1]) {
  const pitch = step.toFixed(2) + 'mm'
  for (const columns of [1, 2])
    for (let rows = 1; rows <= 40; rows++)
      add(
        'Штыревые разъёмы',
        'Connector_PinHeader_' + pitch,
        'PinHeader_' + columns + 'x' + String(rows).padStart(2, '0') + '_P' + pitch + '_Vertical',
        columns * rows,
        (i) => [(i % columns) * step, Math.floor(i / columns) * step],
      )
}
function pair(family: string, library: string, part: string, pitches: number[], suffix = '') {
  for (const step of pitches)
    add(family, library, part + '_P' + step.toFixed(2) + 'mm' + suffix, 2, (i) => [i * step, 0])
}
const resistors: [string, number[]][] = [
  ['0204_L3.6mm_D1.6mm', [5.08, 7.62]],
  ['0207_L6.3mm_D2.5mm', [7.62, 10.16, 15.24]],
  ['0309_L9.0mm_D3.2mm', [12.7, 15.24, 20.32, 25.4]],
  ['0411_L9.9mm_D3.6mm', [12.7, 15.24, 20.32, 25.4]],
]
for (const [body, pitches] of resistors)
  pair('Резисторы', 'Resistor_THT', 'R_Axial_DIN' + body, pitches, '_Horizontal')
for (const part of ['D_DO-35_SOD27', 'D_DO-41_SOD81'])
  pair('Диоды', 'Diode_THT', part, [7.62, 10.16, 12.7], '_Horizontal')
for (const d of [3, 4, 5, 8, 10, 20])
  add('Светодиоды', 'LED_THT', 'LED_D' + d + '.0mm', 2, (i) => [i * 2.54, 0])
const caps: [string, number[]][] = [
  ['CP_Radial_D4.0mm', [1.5, 2]],
  ['CP_Radial_D5.0mm', [2, 2.5]],
  ['CP_Radial_D6.3mm', [2.5]],
  ['CP_Radial_D8.0mm', [2.5, 3.5, 3.8, 5]],
  ['C_Disc_D10.0mm_W2.5mm', [5]],
  ['C_Disc_D10.5mm_W5.0mm', [5, 7.5, 10]],
]
for (const [part, pitches] of caps) pair('Конденсаторы', 'Capacitor_THT', part, pitches)
const packages: [string, number, number, number?][] = [
  ['TO-92', 3, 1.27, -1.27],
  ['TO-92_Wide', 3, 2.54, -2.54],
  ['TO-92_Inline', 3, 1.27],
  ['TO-92_Inline_Wide', 3, 2.54],
  ['TO-126-3_Vertical', 3, 2.28],
  ['TO-220-2_Vertical', 2, 5.08],
  ['TO-220-3_Vertical', 3, 2.54],
  ['TO-220-4_Vertical', 4, 2.54],
  ['TO-247-3_Vertical', 3, 5.45],
]
for (const [part, n, pitch, offset = 0] of packages)
  add('Корпуса TO', 'Package_TO_SOT_THT', part, n, (i) => [i * pitch, i === 1 ? offset : 0])
