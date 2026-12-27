const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const fixtures = require('./circuits.cjs')
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-resume-'))
const loader = path.join(directory, 'ngspice.cjs')
fs.copyFileSync('.engine/ngspice.js', loader)
async function solve(kind, stops) {
  const m = await require(loader)({ wasmBinary: fs.readFileSync('.engine/ngspice.wasm') })
  const logic = kind === 'mixed'
  if (logic) {
    const paths = ['analog', 'digital'].map((name) => '/usr/lib/ngspice/' + name + '.cm')
    for (const prefix of ['/usr', '/usr/local'])
      m.FS.writeFile(
        prefix + '/share/ngspice/scripts/spinit',
        paths.map((path) => 'codemodel ' + path + '\n').join(''),
      )
    for (const path of paths)
      await m.loadDynamicLibrary(path, { global: true, nodelete: true, allowUndefined: true })
  }
  const engine = new m.NgSpiceWasm()
  // Compare a live change at 1.7 ms with the same step specified in advance.
  const deck = stops
    ? fixtures[kind]
    : fixtures[kind].replace('input 0 5', 'input 0 PWL(0 5 1.7m 5 1.700001m 0)')
  engine.loadNetlist(deck + '\n.end\n', '')
  function command(s) {
    assert.equal(engine.command(s), 0, s)
  }
  command('set no_mem_check')
  const count = stops ? (logic ? 120 : 80) : 1
  let previous
  for (let i = 1; i <= count; i++) {
    const time = i * 25e-6
    if (i < count) command('stop when time = ' + time)
    command(i === 1 ? 'run' : 'resume')
    const raw = JSON.parse(engine.getRawResultJson())
    const plot = raw.plots.find((p) => p.name === raw.currentPlot)
    const v = Object.fromEntries(plot.vectors.map((v) => [v.name, v.real]))
    const q = raw.events.find((e) => e.name === 'q')?.points
    // Polling ngSpice_AllEvtNodes adds this diagnostic for a circuit with no digital nodes.
    assert.deepEqual(
      raw.diagnostics.errors.filter((e) => logic || e !== 'Error: no event nodes found.'),
      [],
    )
    if (stops) {
      assert(Math.abs(v.time.at(-1) - time) < 1e-12, [time, v.time.at(-1)])
      if (previous) {
        assert(v.time.length > previous.time.length)
        assert.equal(v.time[previous.time.length - 1], previous.time.at(-1))
        assert.equal(v.out[previous.time.length - 1], previous.out.at(-1))
      }
      if (i < count) command('delete all')
      if (i === 68) {
        if (logic) assert.equal(q.at(-1).value[0], '1')
        command('alter v1=0')
      }
    }
    previous = { ...v, q }
  }
  return previous
}
async function test(kind) {
  const one = await solve(kind, false)
  const steps = await solve(kind, true)
  const channel = kind === 'mixed' ? 'data' : 'out'
  let diff = 0,
    j = 0
  for (const [i, t] of steps.time.entries()) {
    while (j + 2 < one.time.length && one.time[j + 1] < t) j++
    const f = (t - one.time[j]) / (one.time[j + 1] - one.time[j])
    const expected = one[channel][j] * (1 - f) + one[channel][j + 1] * f
    diff = Math.max(diff, Math.abs(steps[channel][i] - expected))
  }
  console.log(kind, 'max error', diff, 'events', steps.q)
  assert(diff < 0.00001)
  assert.deepEqual(steps.q, one.q)
}
test('rc')
  .then(() => test('mixed'))
  .finally(() => fs.rmSync(directory, { recursive: true, force: true }))
