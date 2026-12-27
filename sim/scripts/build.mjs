import { build } from 'esbuild'
import { readdirSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
const hash = (file) => JSON.stringify(createHash('sha256').update(readFileSync(file)).digest('hex'))
rmSync('dist', { recursive: true, force: true })
cpSync('public', 'dist', { recursive: true })
cpSync('.engine', 'dist', { recursive: true })
const define = {
  ENGINE: hash('.engine/ngspice.wasm'),
  MODELS: JSON.stringify(
    createHash('sha256')
      .update(
        ['catalog', 'mixed', 'circuit', 'resources', 'spice', 'controls']
          .map((key) => hash('src/' + key + '.ts'))
          .join(),
      )
      .digest('hex'),
  ),
}
await build({
  entryPoints: ['src/circuit.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'SimModel',
  outfile: 'dist/model.js',
  define,
})
await build({
  entryPoints: ['run', 'project', 'app', 'circuit', 'editor', 'measure', 'scope', 'resources', 'spice'].map(
    (name) => 'src/' + name + '.ts',
  ),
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
  modelSchema,
  blockSchema,
  serialize,
} = await import('../dist/project.js')
const { example, mixedExample } = await import('../dist/circuit.js')
for (const [name, project] of Object.entries({
  divider: example(false),
  rc: example(),
  logic: mixedExample(false),
  mixed: mixedExample(true),
})) {
  writeFileSync('dist/' + name + '.psim', serialize(project))
}
// Rebuild the fingerprints of bundled examples only. User files retain their original revision.
for (const name of readdirSync('examples').filter((file) => file.endsWith('.psim'))) {
  const project = await verified(JSON.parse(readFileSync('examples/' + name, 'utf8')))
  project.models = fingerprints
  writeFileSync('dist/' + name, serialize(project))
}
writeFileSync('dist/project-v1.schema.json', JSON.stringify(schema, null, 2))
writeFileSync('dist/project-v2.schema.json', JSON.stringify(schemaV2, null, 2))
writeFileSync('dist/project-v3.schema.json', JSON.stringify(schemaV3, null, 2))
writeFileSync('dist/project-v4.schema.json', JSON.stringify(schemaV4, null, 2))
writeFileSync('dist/project-v5.schema.json', JSON.stringify(schemaV5, null, 2))
writeFileSync('dist/model-v2.schema.json', JSON.stringify(blockSchema, null, 2))
writeFileSync('dist/model-v1.schema.json', JSON.stringify(modelSchema, null, 2))
cpSync('node_modules/zod/LICENSE', 'dist/ZOD-LICENSE.txt')
const files = readdirSync('dist').sort()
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
