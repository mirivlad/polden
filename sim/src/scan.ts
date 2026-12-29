import { raster, rgbPins, type Picture } from './rgb'

// Functional bitmap/attribute sequencer. The external bus supplies both
// bytes, including any addressing errors, before the next eight dots shift out.
const line = 448
export const scanPins = [
  'pclk',
  'reset',
  'border0',
  'border1',
  'border2',
  ...Array.from({ length: 8 }, (_, i) => 'd' + i),
  'vcc',
  'gnd',
  'int',
  'sel',
  'req',
  ...Array.from({ length: 13 }, (_, i) => 'v' + i),
  'hs',
  'vs',
  'r',
  'g',
  'b',
  'i',
]
type Wire = { v: number }
export function scanner(
  pin: (role: string) => Wire,
  border: Wire[],
  read: (offset: number) => number,
  pixelHz: number,
  lines: number,
  display?: { id: string; input: (role: string) => Wire },
) {
  const field = line * lines
  const [hs, vs, r, g, b, i] = rgbPins.slice(1).map(pin)
  const irq = pin('int')
  const inputs = display && rgbPins.map(display.input)
  const samples = inputs?.map(() => new Int8Array(field))
  const history = inputs?.map(() => new Int8Array(256))
  let pos = 0,
    frame = 0,
    bitmap = 0,
    attr = 0
  let picture: Picture | undefined
  function dot() {
    const x = pos % line,
      y = Math.floor(pos / line)
    hs.v = Number(x < 320)
    vs.v = Number(y < 240)
    let color = (border[0].v & 1) | ((border[1].v & 1) << 1) | ((border[2].v & 1) << 2)
    if (x >= 32 && x < 288 && y >= 24 && y < 216) {
      const row = y - 24
      if (!(x & 7)) {
        const column = (x - 32) >> 3
        bitmap = read(((row & 192) << 5) | ((row & 7) << 8) | ((row & 56) << 2) | column)
        attr = read(6144 + 32 * (row >> 3) + column)
      }
      const ink = (bitmap >> (7 - (x & 7))) & 1
      const flash = (attr >> 7) & (frame >> 4)
      color = ((ink ^ flash ? attr : attr >> 3) & 7) | ((attr >> 3) & 8)
    }
    b.v = color & 1
    r.v = (color >> 1) & 1
    g.v = (color >> 2) & 1
    i.v = color >> 3
    if (inputs && samples && history) {
      for (let j = 1; j < inputs.length; j++) {
        samples[j][pos] = inputs[j].v
        history[j][pos & 255] = inputs[j].v
      }
    }
    if (++pos === field) {
      pos = 0
      frame++
      if (samples && display) picture = { ...raster(display.id, samples, pixelHz, true), serial: frame }
    }
  }
  return {
    tick() {
      irq.v = Number(pos < 248 * line || pos >= 248 * line + 64)
      dot()
      dot()
      return irq.v === 0
    },
    picture: () => picture,
    monitor: display && { id: display.id, history: history! },
  }
}
