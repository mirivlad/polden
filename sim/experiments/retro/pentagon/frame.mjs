// Display a captured 6912-byte screen, first FLASH phase. This is a memory viewer, not a raster model.
import { readFileSync, writeFileSync } from 'node:fs'

const bytes = readFileSync(process.argv[2])
if (bytes.length !== 6912) throw Error('Для экрана 256×192 нужно 6912 байт')
const paths = Array.from({ length: 16 }, () => [])
for (let y = 0; y < 192; y++) {
  const row = (y & 192) * 32 + (y & 7) * 256 + (y & 56) * 4
  let start = 0,
    previous = -1
  for (let x = 0; x < 256; x++) {
    const column = x >> 3
    const attr = bytes[6144 + 32 * (y >> 3) + column]
    const ink = bytes[row + column] & (128 >> (x & 7))
    const color = ((ink ? attr : attr >> 3) & 7) | ((attr >> 3) & 8)
    if (previous !== color) {
      if (x > 0) paths[previous].push('M' + start + ' ' + y + 'H' + x + 'v1H' + start + 'z')
      previous = color
      start = x
    }
  }
  paths[previous].push('M' + start + ' ' + y + 'H256v1H' + start + 'z')
}
const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="576" viewBox="0 0 256 192" shape-rendering="crispEdges">',
]
for (const [i, path] of paths.entries()) {
  if (!path.length) continue
  const rgb = [2, 4, 1].map((bit) => (i & bit ? (i & 8 ? 'ff' : 'c8') : '00')).join('')
  svg.push('<path fill="#' + rgb + '" d="' + path.join('') + '"/>')
}
svg.push('</svg>')
writeFileSync(process.argv[3], svg.join('\n'))
