// Inspect Emscripten's in-memory filesystem after the actual WASM module has loaded.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, mkdtempSync, copyFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

async function check(directory) {
  // Load the generated CommonJS factory independently of the surrounding package's module type.
  const temp = mkdtempSync(join(tmpdir(), 'sim-wasm-'))
  try {
    const loader = join(temp, 'ngspice.cjs')
    copyFileSync(join(directory, 'ngspice.js'), loader)
    const wasmBinary = readFileSync(join(directory, 'ngspice.wasm'))
    const { FS } = await require(loader)({ wasmBinary })
    const modules = []
    function visit(dir) {
      for (const name of FS.readdir(dir)) {
        if (name === '.' || name === '..') continue
        const path = dir + '/' + name
        if (FS.isDir(FS.lstat(path).mode)) visit(path)
        else if (name.endsWith('.cm')) modules.push(path)
      }
    }
    visit('/usr')
    assert.deepEqual(modules.sort(), ['/usr/lib/ngspice/analog.cm', '/usr/lib/ngspice/digital.cm'])
    // Only the worker should load models. The stock spinit also requests absent files over HTTP.
    for (const prefix of ['/usr', '/usr/local']) {
      const init = FS.readFile(prefix + '/share/ngspice/scripts/spinit', { encoding: 'utf8' })
      assert.doesNotMatch(init, /^\s*codemodel\s/m)
    }
    const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
    console.log(sha(wasmBinary), 'ngspice.wasm')
    for (const path of modules) {
      const bytes = FS.readFile(path)
      assert(WebAssembly.validate(bytes))
      console.log(sha(bytes), path)
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
check(process.argv[2] || '.engine').catch((err) => {
  console.error(err)
  process.exitCode = 1
})
