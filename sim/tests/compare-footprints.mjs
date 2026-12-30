// Optional independent reference files. Run from sim with the KiCad footprints directory as argument.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'esbuild'
import { footprints } from '../dist/footprints.js'
const root = process.argv[2]
assert.ok(root, 'Укажите каталог посадочных мест KiCad')
const parser = await build({
  entryPoints: ['../components/kicad.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  tsconfig: 'tsconfig.json',
})
const { readPads } = await import(
  'data:text/javascript;base64,' + Buffer.from(parser.outputFiles[0].contents).toString('base64')
)
let pads = 0
for (const f of footprints) {
  const source = await readFile(join(root, f.library + '.pretty', f.name + '.kicad_mod'), 'utf8')
  const ref = readPads(source)
  assert.equal(ref.name, f.name)
  assert.deepEqual(
    ref.pads.sort((a, b) => Number(a.pad) - Number(b.pad)),
    f.pads,
    f.name,
  )
  pads += ref.pads.length
}
console.log(footprints.length, 'footprints,', pads, 'contacts match')
