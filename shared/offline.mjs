import { createHash } from 'node:crypto'
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs'

export function offline() {
  const { name, version } = JSON.parse(readFileSync('package.json'))
  const files = readdirSync('dist', { recursive: true })
    .filter((file) => statSync('dist/' + file).isFile())
    .sort()
  const worker = readFileSync(new URL('./offline.js', import.meta.url), 'utf8')
  const fingerprint = createHash('sha256').update(worker)
  for (const file of files)
    fingerprint.update(file).update(
      createHash('sha256')
        .update(readFileSync('dist/' + file))
        .digest(),
    )
  writeFileSync(
    'dist/sw.js',
    `const CACHE="${name}-${version}-${fingerprint.digest('hex')}", PREFIX="${name}-", FILES=${JSON.stringify(files)};\n` +
      worker,
  )
}
