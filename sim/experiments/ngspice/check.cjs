const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { chromium, firefox } = require('playwright');
const circuits = require('./circuits.cjs');

const files = {
  '/worker.js': __dirname + '/worker.js',
  '/ngspice.js': 'easy/wasm-lib/ngspice.js',
  '/ngspice.wasm': 'easy/wasm-lib/ngspice.wasm',
};
const server = http.createServer((req, res) => {
  if (req.url === '/') return res.end('<!doctype html><title>ngspice</title>');
  if (!Object.hasOwn(files, req.url)) return res.writeHead(404).end();
  res.setHeader('Content-Type', req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
  res.end(fs.readFileSync(files[req.url]));
});

// Time cancellation through the next verified result, including module startup.
function runWorker({ deck, cancel }) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/worker.js');
    const timer = setTimeout(() => finish(null, 'worker timeout'), 30000);
    function finish(result, error) {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(new Error(error));
      else resolve(result);
    }
    worker.onerror = event => finish(null, event.message);
    worker.onmessage = ({ data }) => {
      if (data.started) {
        if (cancel) setTimeout(() => finish({ stopped: performance.now() }), 20);
        return;
      }
      finish(data, data.failure || (cancel && 'job finished before cancellation'));
    };
    worker.postMessage(deck);
  });
}

function native(name, deck) {
  const digital = deck.includes('d_dff');
  const output = name + '.dat';
  fs.rmSync(output, { force: true });
  const commands = ['.control', 'set numdgt=16', 'run',
    'wrdata ' + output + ' v(out)' + (digital ? ' v(data)' : '')];
  if (digital) commands.push('eprint d clk q');
  const file = name + '.cir';
  fs.writeFileSync(file, [deck, ...commands, 'quit', '.endc', '.end', ''].join('\n'));
  const log = execFileSync('./install/bin/ngspice', ['-n', '-b', file], { encoding: 'utf8' });
  const rows = fs.readFileSync(output, 'utf8').trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
  const events = {};
  if (digital) {
    for (const line of log.split('\n')) {
      const row = line.trim().split(/\s+/);
      if (row.length !== 4 || !Number.isFinite(+row[0]) || !/^[01U]s$/.test(row[1])) continue;
      ['d', 'clk', 'q'].forEach((key, i) => {
        const points = events[key] ??= [];
        if (points.at(-1)?.value !== row[i + 1]) points.push({ step: +row[0], value: row[i + 1] });
      });
    }
    assert.equal(events.q.length, name === 'dff' ? 3 : 2);
  }
  return { rows, events };
}

function compare(name, result, reference) {
  assert.equal(result.code, 0);
  assert.deepEqual(result.diagnostics.errors, []);
  assert(result.bytes > 0 && result.bytes <= 256 * 1024 * 1024);
  const { out, time, data } = result.vectors;
  const scale = time ?? result.vectors['v-sweep'];
  // Shared ngspice can prepend the DC operating point at the first sweep value.
  if (name === "diode" && scale[0] === scale[1]) {
    assert.equal(out.length, reference.rows.length + 1);
    assert(Math.abs(out[0] - out[1]) < 1e-9);
    scale.shift();
    out.shift();
  }
  assert.equal(out.length, reference.rows.length);
  let voltageError = 0;
  let eventError = 0;
  reference.rows.forEach(([x, y, , input], i) => {
    if (name !== 'divider') assert(Math.abs(scale[i] - x) < 1e-12);
    assert(Number.isFinite(out[i]));
    voltageError = Math.max(voltageError, Math.abs(out[i] - y));
    if (input !== undefined) voltageError = Math.max(voltageError, Math.abs(data[i] - input));
  });
  assert(voltageError < 1e-6);
  assert.equal(result.events.length, Object.keys(reference.events).length);
  for (const [key, expected] of Object.entries(reference.events)) {
    const points = result.events.find(event => event.name === key).points;
    assert.deepEqual(points.map(p => p.value), expected.map(p => p.value));
    points.forEach((point, i) => {
      eventError = Math.max(eventError, Math.abs(point.step - expected[i].step));
    });
  }
  assert(eventError < 1e-12);
  if (name === 'divider') {
    assert.equal(out[0], 2.5);
    assert.equal(result.vectors['v1#branch'][0], -0.0025);
  }
  if (name === 'rc') assert(Math.abs(out[time.findIndex(x => x >= 0.001)] - 3.1606) < 0.004);
  if (name === 'diode') assert(out.at(-1) > 0.6 && out.at(-1) < 0.8);
  if (name === 'mixed' || name === 'fine') {
    assert(Math.abs(out.at(-1) - 4.5) < 1e-6);
    const edge = result.events.find(e => e.name === 'd').points.at(-1).step;
    assert(Math.abs(edge + 0.001 * Math.log(0.4)) <= (name === 'fine' ? 5e-7 : 1e-6));
  }
  console.log(name, { points: out.length, voltageError, eventError, bytes: result.bytes,
    ms: result.elapsed, last: out.at(-1) });
}

async function check(browserType, references) {
  const browser = await browserType.launch();
  try {
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port);
    console.log(browserType.name(), browser.version());
    const run = (deck, cancel = false) => page.evaluate(runWorker, { deck, cancel });
    for (const [name, deck] of Object.entries(circuits)) {
      compare(name, await run(deck), references[name]);
    }
    const long = await run(`Four RC channels
V1 input 0 5
R1 input out 1k
C1 out 0 1u ic=0
R2 input b 2k
C2 b 0 1u ic=0
R3 input c 3k
C3 c 0 1u ic=0
R4 input d 4k
C4 d 0 1u ic=0
.tran 1u 110m 0 1u uic`);
    assert(long.bytes <= 256 * 1024 * 1024 && long.count > 100000 && Math.abs(long.end - 0.11) < 1e-10 && Math.abs(long.last - 5) < 1e-6);
    console.log('binary', long);
    const bad = await run('Bad model\nD1 out 0 missing\n.op');
    assert(bad.diagnostics.errors.length > 0);
    compare('divider', await run(circuits.divider), references.divider);
    for (let i = 0; i < 10; i++) {
      const { stopped } = await run(circuits.rc.replace('2m 0', '10 0'), true);
      const next = await run(circuits.divider);
      const recovery = await page.evaluate(() => performance.now()) - stopped;
      assert.equal(next.code, 0);
      assert.deepEqual(next.diagnostics.errors, []);
      assert.equal(next.vectors.out[0], 2.5);
      console.log('cancel to new result, ms', recovery);
    }
  } finally {
    await browser.close();
  }
}

server.listen(0, '127.0.0.1', async () => {
  try {
    const references = {};
    for (const [name, deck] of Object.entries(circuits)) references[name] = native(name, deck);
    for (const type of [chromium, firefox]) await check(type, references);
  } finally {
    server.close();
  }
});
