// One isolated calculation, no shared clock and no dependencies on the CAD app.
importScripts('ngspice.js');

onmessage = async ({ data }) => {
  try {
    const module = await createNgspiceModule();
    const dir = '/usr/lib/ngspice';
    const scripts = '/usr/share/ngspice/scripts';
    module.FS.mkdirTree(scripts);
    module.FS.mkdirTree(dir);
    const models = ['analog', 'digital'].map(name => dir + '/' + name + '.cm');
    module.FS.writeFile(scripts + '/spinit', models.map(path => 'codemodel ' + path + '\n').join(''));
    for (const path of models) {
      await module.loadDynamicLibrary(path, { global: true, nodelete: true, allowUndefined: true });
    }
    const engine = new module.NgSpiceWasm();
    engine.loadNetlist(data + '\n.end\n', '');
    // No host /proc/meminfo in MEMFS. Limit linear memory at link time.
    if (engine.command('set no_mem_check')) throw Error('cannot configure memory check');
    postMessage({ started: true });
    const start = performance.now();
    const code = engine.run();
    const elapsed = performance.now() - start;
    const raw = JSON.parse(engine.getRawResultJson());
    const plot = raw.plots.find(p => p.name === raw.currentPlot);
    const vectors = Object.fromEntries((plot?.vectors ?? []).map(v => [v.name, v.real]));
    if (!code && raw.diagnostics.errors.length === 1 && raw.diagnostics.errors[0].includes('100,000')) {
      // Compare binary rawfile export with the JSON limit on this real trace.
      if (engine.command('set filetype=binary') || engine.command('write /long.raw v(out) v(b) v(c) v(d)')) {
        throw Error('binary export failed');
      }
      const file = module.FS.readFile('/long.raw');
      const header = new TextDecoder().decode(file.subarray(0, 512));
      const offset = header.indexOf('Binary:\n') + 8;
      if (offset < 8 || !/No. Variables:\s+5/.test(header)) throw Error(header);
      const count = Number(header.match(/No. Points:\s+(\d+)/)[1]);
      const view = new DataView(file.buffer, file.byteOffset + offset);
      const stride = 5 * 8;
      if (view.byteLength !== count * stride) throw Error('invalid raw length');
      let previous = -1;
      for (let i = 0; i < count; i++) {
        const time = view.getFloat64(i * stride, true);
        if (!(time > previous)) throw Error('non-increasing time');
        previous = time;
        for (let channel = 1; channel <= 4; channel++) {
          const voltage = view.getFloat64(i * stride + channel * 8, true);
          const expected = 5 * (1 - Math.exp(-time / (channel * 0.001)));
          if (!(Math.abs(voltage - expected) < 0.001)) throw Error('unexpected RC voltage');
        }
      }
      postMessage({ count, bytes: module.HEAPU8.byteLength,
        end: previous, last: view.getFloat64(view.byteLength - 8, true) });
      return;
    }
    postMessage({ code, elapsed, bytes: module.HEAPU8.byteLength, vectors,
      events: raw.events, diagnostics: raw.diagnostics });
  } catch (error) {
    postMessage({ failure: String(error) + '\n' + error.stack });
  }
};
