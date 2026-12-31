import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { mkdirSync, statSync, readdirSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
const hash = (file) => JSON.stringify(createHash('sha256').update(readFileSync(file)).digest('hex'))
rmSync('dist', { recursive: true, force: true })
cpSync('public', 'dist', { recursive: true })
cpSync('../pcb/public', 'dist', { recursive: true })
execFileSync(process.execPath, ['../platform/build.mjs', 'dist/platform'])
const devicePage = 'dist/platform/device.html'
writeFileSync(devicePage, readFileSync(devicePage, 'utf8').replace('id="scheme" hidden', 'id="scheme"'))
cpSync('.engine', 'dist', { recursive: true })
const define = {
  ENGINE: hash('.engine/ngspice.wasm'),
  MODELS: JSON.stringify(
    createHash('sha256')
      .update(hash('node_modules/rp2040js/package.json'))
      .update(hash('node_modules/avr8js/package.json'))
      .update(hash('public/z80.wasm'))
      .update(hash('public/rv32.wasm'))
      .update(hash('src/z80.ts'))
      .update(hash('../components/part.ts'))
      .update(hash('../components/supplier.ts'))
      .update(hash('src/parts.ts'))
      .update(hash('src/erc.ts'))
      .update(hash('src/pin-board.ts'))
      .update(hash('src/clock-chain.ts'))
      .update(hash('src/rgb.ts'))
      .update(hash('src/scan.ts'))
      .update(hash('src/logic-capture.ts'))
      .update(hash('src/bus-logic.ts'))
      .update(hash('src/memory-bus.ts'))
      .update(hash('../components/ttl.ts'))
      .update(hash('../components/ym2149.ts'))
      .update(hash('../components/fdc.ts'))
      .update(hash('src/contacts.ts'))
      .update(
        ['catalog', 'hdl', 'avr', 'mcu-wiring', 'pico', 'pico2', 'thermal', 'lcd', 'power-block', 'mixed', 'circuit', 'resources', 'spice', 'controls']
          .map((key) => hash('src/' + key + '.ts'))
          .join(),
      )
      .digest('hex'),
  ),
}
await build({
  entryPoints: ['src/circuit.ts'],
  tsconfig: 'tsconfig.json',
  bundle: true,
  format: 'iife',
  globalName: 'SimModel',
  outfile: 'dist/model.js',
  define,
})
await build({
  entryPoints: [
    'parts',
    'pcb-transfer',
    'api-v1',
    'import-parts',
    'hdl',
    'pin-board',
    'memory-bus',
    'routes',
    'net-worker',
    'net-view',
    'power-block',
    'z80',
    'z80-worker',
    'avr-worker',
    'avr',
    'pico',
    'pico2',
    'lcd',
    'firmware',
    'run',
    'project',
    'app',
    'circuit',
    'editor',
    'measure',
    'scope',
    'resources',
    'spice',
  ].map((name) => 'src/' + name + '.ts').concat(['../components/footprints.ts','../pcb/pcb.ts','../pcb/board.ts','../pcb/copper.ts','../pcb/kicad.ts','../pcb/mechanical.ts']),
  outbase: '..',
  entryNames: '[name]',
  tsconfig: 'tsconfig.json',
  bundle: true,
  format: 'esm',
  splitting: true,
  outdir: 'dist',
  define,
})
const {
  build: fingerprints,
  verified,
  schema,
  schemaV2,
  schemaV3,
  schemaV4,
  schemaV5,
  schemaV6,
  schemaV7,
  schemaV8,
  schemaV9,
  schemaV10,
  schemaV11,
  schemaV12,
  schemaV13,
  schemaV14,
  schemaV15,
  partSchema,
  modelSchema,
  blockSchema,
  serialize,
} = await import('../dist/project.js')
mkdirSync('dist/Examples')
// Rebuild the fingerprints of bundled examples only. User files retain their original revision.
for (const name of readdirSync('Examples').filter((file) => file.endsWith('.psim'))) {
  const project = await verified(JSON.parse(readFileSync('Examples/' + name, 'utf8')))
  project.models = fingerprints
  writeFileSync('dist/Examples/' + name, serialize(project))
}
writeFileSync('dist/project-v1.schema.json', JSON.stringify(schema, null, 2))
writeFileSync('dist/project-v2.schema.json', JSON.stringify(schemaV2, null, 2))
writeFileSync('dist/project-v3.schema.json', JSON.stringify(schemaV3, null, 2))
writeFileSync('dist/project-v4.schema.json', JSON.stringify(schemaV4, null, 2))
writeFileSync('dist/project-v5.schema.json', JSON.stringify(schemaV5, null, 2))
writeFileSync('dist/project-v6.schema.json', JSON.stringify(schemaV6, null, 2))
writeFileSync('dist/project-v7.schema.json', JSON.stringify(schemaV7, null, 2))
writeFileSync('dist/project-v8.schema.json', JSON.stringify(schemaV8, null, 2))
writeFileSync('dist/project-v9.schema.json', JSON.stringify(schemaV9, null, 2))
writeFileSync('dist/project-v10.schema.json', JSON.stringify(schemaV10, null, 2))
writeFileSync('dist/project-v11.schema.json', JSON.stringify(schemaV11, null, 2))
writeFileSync('dist/project-v12.schema.json', JSON.stringify(schemaV12, null, 2))
const { boardSchema, mechanicalSchema, copperSchema } = await import('../dist/board.js')
writeFileSync('dist/board-v3.schema.json', JSON.stringify(copperSchema, null, 2))
writeFileSync('dist/board-v2.schema.json', JSON.stringify(mechanicalSchema, null, 2))
writeFileSync('dist/board-v1.schema.json', JSON.stringify(boardSchema, null, 2))
writeFileSync('dist/project-v15.schema.json', JSON.stringify(schemaV15, null, 2))
cpSync('cores/rv32/LICENSE', 'dist/MINIRV32-LICENSE.txt')
writeFileSync('dist/project-v14.schema.json', JSON.stringify(schemaV14, null, 2))
cpSync('node_modules/rp2040js/LICENSE', 'dist/RP2040JS-LICENSE.txt')
writeFileSync('dist/project-v13.schema.json', JSON.stringify(schemaV13, null, 2))
writeFileSync('dist/part-v1.schema.json', JSON.stringify(partSchema, null, 2))
cpSync('node_modules/avr8js/LICENSE', 'dist/AVR8JS-LICENSE.txt')
writeFileSync('dist/model-v2.schema.json', JSON.stringify(blockSchema, null, 2))
writeFileSync('dist/model-v1.schema.json', JSON.stringify(modelSchema, null, 2))
cpSync('node_modules/zod/LICENSE', 'dist/ZOD-LICENSE.txt')
const files = readdirSync('dist', { recursive: true })
  .filter((file) => statSync('dist/' + file).isFile())
  .sort()
const version = JSON.parse(readFileSync('package.json')).version
const worker = readFileSync('scripts/offline.js', 'utf8')
const fingerprint = createHash('sha256')
  .update(worker)
  .update(files.map((f) => f + hash('dist/' + f)).join())
  .digest('hex')
writeFileSync(
  'dist/sw.js',
  `const CACHE="polden-sim-${version}-${fingerprint}", FILES=${JSON.stringify(files)};\n` + worker,
)
