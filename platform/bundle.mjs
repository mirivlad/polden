import { basename } from 'node:path'
import { offline } from '../shared/offline.mjs'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { cpSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
cpSync('../shared/start-site', 'start-site')
rmSync('dist', { recursive: true, force: true })
execFileSync(process.execPath, ['build.mjs', 'dist/platform'])
const device = 'dist/platform/device.html'
writeFileSync(device, readFileSync(device, 'utf8').replace('id="scheme" hidden', 'id="scheme"'))
cpSync('dist/platform/index.html', 'dist/index.html')
cpSync('node_modules/zod/LICENSE', 'dist/ZOD-LICENSE.txt')
// Only the document readers and transfer algorithms are needed. No simulation runtime.
await build({
  entryPoints: ['../shared/install.ts', 'project.js', '../sim/src/pcb-transfer.ts', '../pcb/mechanical.ts'],
  entryNames: '[name]',
  nodePaths: [process.cwd() + '/node_modules'],
  define: { ENGINE: 'undefined', MODELS: 'undefined' },
  bundle: true,
  format: 'esm',
  splitting: true,
  outdir: 'dist',
})
offline()

// Keep Go sources and the login form outside the public files and offline cache.
rmSync('build/server', { recursive: true, force: true })
cpSync('../cad/server', 'build/server', {
  recursive: true,
  filter: (file) => /^(server|migrations|go\.mod|go\.sum|.+\.go|.+\.sql)$/.test(basename(file)),
})
for (const ext of ['html', 'css', 'js']) cpSync('../cad/webcad/site/session.' + ext, 'build/session.' + ext)
