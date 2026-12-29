// Inputs are sampled on both generator edges, in the order of the monitor pins.
// RGBI is latched at a rising pixel clock. /HS and /VS blank the raster while low.
export const rgbPins = ['pclk', 'hs', 'vs', 'r', 'g', 'b', 'i']
export type Picture = {
  serial?: number
  id: string
  message: string
  horizontal: number
  vertical: number
  width: number
  height: number
  pixels: Uint8Array
}

export function raster(id: string, signals: Int8Array[], rate: number, latched = false): Picture {
  const [clk, h, v, r, g, b, i] = signals
  const n = clk.length
  const result = {
    id,
    message: '',
    horizontal: 0,
    vertical: 0,
    width: 0,
    height: 0,
    pixels: new Uint8Array(0),
  }
  function lost(reason: string) {
    return { ...result, message: 'Нет синхронизации · ' + reason }
  }
  for (const [index, line] of signals.entries()) {
    if (line.includes(-1)) return lost(rgbPins[index].toUpperCase() + ' · нет сигнала')
  }
  // Start at the first unblanked line, independently of the phase of the processor.
  const rising = (line: Int8Array, t: number) => line[t] === 1 && line[(t + n - 1) % n] === 0
  function edges(line: Int8Array) {
    const times: number[] = []
    for (let t = 0; t < n; t++) if (rising(line, t)) times.push(t)
    const period = n / times.length
    if (!times.length || times.some((t, j) => t - times[0] !== j * period)) return
    return { start: times[0], period }
  }
  const lines = edges(h),
    fields = edges(v)
  if (!lines) return lost('HS')
  result.horizontal = rate / lines.period
  if (!fields) return lost('VS')
  result.vertical = rate / fields.period
  if (fields.period % lines.period || fields.period <= lines.period) return lost('HS / VS')
  if (!latched && !edges(clk)) return lost('PCLK')
  const rows: number[][] = []
  let row: number[] | undefined
  for (let offset = 0; offset < fields.period; offset++) {
    const t = (fields.start + offset) % n
    if (!v[t]) break
    if (!h[t]) {
      row = undefined
      continue
    }
    if (!row) {
      if (!rising(h, t)) return lost('VS внутри строки')
      row = []
      rows.push(row)
    }
    if (latched || rising(clk, t)) row.push(b[t] | (r[t] << 1) | (g[t] << 2) | (i[t] << 3))
  }
  const width = rows[0]?.length
  if (!width || rows.some((line) => line.length !== width)) return lost('PCLK / HS')
  const pixels = new Uint8Array(width * rows.length)
  rows.forEach((row, i) => pixels.set(row, i * width))
  return { ...result, width, height: rows.length, pixels }
}
