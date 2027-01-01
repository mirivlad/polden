import { build } from 'esbuild'
import { cpSync, rmSync, writeFileSync } from 'node:fs'
import { offline } from '../shared/offline.mjs'

cpSync('../shared/start-site', 'start-site')
rmSync('dist', { recursive: true, force: true })
cpSync('public', 'dist', { recursive: true })
cpSync('dist/pcb.html', 'dist/index.html')
cpSync('../shared/account.js', 'dist/platform/account.js')
cpSync('node_modules/zod/LICENSE', 'dist/ZOD-LICENSE.txt')
await build({
  entryPoints: [
    'history.ts',
    'angles.ts',
    'profiles.ts',
    'project.ts',
    'pcb.ts',
    'board.ts',
    'copper.ts',
    'mechanical.ts',
    'kicad.ts',
    '../components/footprints.ts',
  ],
  entryNames: '[name]',
  tsconfig: 'tsconfig.json',
  bundle: true,
  format: 'esm',
  splitting: true,
  outdir: 'dist',
})
const { boardSchema, mechanicalSchema, copperSchema, outlineSchema } = await import('./dist/board.js')
for (const [i, schema] of [boardSchema, mechanicalSchema, copperSchema, outlineSchema].entries())
  writeFileSync('dist/board-v' + (i + 1) + '.schema.json', JSON.stringify(schema, null, 2))
offline()
