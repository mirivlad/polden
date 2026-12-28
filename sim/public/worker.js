importScripts('ngspice.js', 'model.js')
// The JSON bridge stops at 100,000 samples. Read the native real-valued
// transient plot directly, checking dimensions before allocating traces.
function transient(module, engine, limit) {
  if (engine.command('set filetype=binary') || engine.command('write /result.raw all'))
    throw Error('Ошибка экспорта переходного процесса')
  const bytes = module.FS.readFile('/result.raw')
  const header = new TextDecoder().decode(bytes.subarray(0, 65536))
  const start = header.indexOf('Binary:\n') + 8
  const count = Number(header.match(/No. Points:\s+(\d+)/)?.[1])
  const columns = Number(header.match(/No. Variables:\s+(\d+)/)?.[1])
  if (
    start < 8 ||
    !header.includes('Flags: real\n') ||
    count < 1 ||
    count > limit ||
    bytes.length - start !== 8 * columns * count
  )
    throw Error('Неполный результат или превышен лимит точек. Сократите интервал.')
  const view = new DataView(bytes.buffer, bytes.byteOffset + start)
  const vectors = new Map()
  for (const match of header.slice(0, start).matchAll(/^\s*(\d+)\s+(\S+)\s+(\S+)/gm)) {
    const n = Number(match[1])
    const name = match[2].replace(/^v\((.+)\)$/, '$1').replace(/^i\((.+)\)$/, '$1#branch')
    if (n >= columns) throw Error('Неизвестная колонка результата')
    const real = new Float64Array(count)
    for (let i = 0; i < count; i++) real[i] = view.getFloat64(8 * (i * columns + n), true)
    vectors.set(name, { real })
  }
  if (vectors.size !== columns || !vectors.has('time')) throw Error('Ошибка структуры результата')
  return vectors
}

onmessage = async ({ data: { protocol, type, runId, revision, snapshot, state, experiment, limits } }) => {
  const send = (type, payload = {}, transfer = []) =>
    postMessage({ protocol, runId, revision, type, ...payload }, transfer)
  try {
    const live = type === 'live'
    if (protocol !== 1 || (!live && type !== 'run') || experiment !== 0)
      throw Error('Неизвестная версия протокола')
    const project = await SimModel.verified(snapshot)
    const compiled = SimModel.compile(project,state)
    const { deck, mode, hasLogic } = compiled
    const { stop, step } = project.experiments[0]
    if (live && (mode !== 'tran' || stop / step > 12000))
      throw Error('Для управления выберите переходный процесс до 12 000 шагов.')
    const limit = Math.min(120000, limits.points)
    const module = await createNgspiceModule()
    if (hasLogic) {
      const dir = '/usr/lib/ngspice'
      const paths = ['analog', 'digital'].map((name) => dir + '/' + name + '.cm')
      const init = paths.map((path) => 'codemodel ' + path + '\n').join('')
      for (const prefix of ['/usr', '/usr/local'])
        module.FS.writeFile(prefix + '/share/ngspice/scripts/spinit', init)
      for (const path of paths)
        await module.loadDynamicLibrary(path, { global: true, nodelete: true, allowUndefined: true })
    }
    const engine = new module.NgSpiceWasm()
    engine.loadNetlist(deck, '')
    engine.command('set no_mem_check')
    const count = live ? SimModel.intervals : 1
    for (let tick = 1; tick <= count; tick++) {
      const target = tick === count ? stop : (stop * tick) / count
      if (tick < count && engine.command('stop when time = ' + target))
        throw Error('Не удалось установить границу расчёта.')
      const code = tick === 1 ? engine.run() : engine.command('resume')
      if (code) throw Error('Не удалось рассчитать схему. Проверьте подключения.')
      const time = readings(module, engine, compiled, limit, target, live, send, project.experiments[0].start)
      if (tick === count) break
      if (engine.command('delete all')) throw Error('Не удалось снять точку останова.')
      const next = new Promise((resolve) => {
        onmessage = ({ data }) => resolve(data)
      })
      send('boundary', { tick, time })
      const message = await next
      if (
        message.protocol !== protocol ||
        message.runId !== runId ||
        message.revision !== revision ||
        message.type !== 'continue' ||
        message.tick !== tick
      )
        throw Error('Нарушена последовательность действий.')
      if (message.action) {
        for (const command of SimModel.alterations(project, message.action, tick, time))
          if (engine.command(command)) throw Error('Не удалось применить действие.')
      }
    }
    send('done')
  } catch (error) {
    const message = error.message || String(error)
    if (/out of memory|allocation failed|cannot enlarge memory/i.test(message))
      send('failed', { code: 'memory', message: 'Не хватило памяти. Сократите интервал или увеличьте шаг.' })
    else if (/singular|timestep too small|convergence/i.test(message))
      send('failed', {
        code: 'engine',
        message: 'Решение не сходится. Проверьте соединения и источники. ' + message,
      })
    else send('failed', { code: error.code ?? 'engine', message, target: error.target })
  }
}

function readings(module, engine, { channels, mode, hasLogic, labels }, limit, target, live, send, start) {
  const raw = JSON.parse(engine.getRawResultJson())
  // The bridge queries XSPICE nodes even for analog decks. A subsequent poll
  // returns this diagnostic from the previous call to ngSpice_AllEvtNodes.
  if (!hasLogic && live)
    raw.diagnostics.errors = raw.diagnostics.errors.filter((s) => s !== 'Error: no event nodes found.')
  const plot = raw.plots.find((p) => p.name === raw.currentPlot)
  const binary =
    mode === 'tran' &&
    !hasLogic &&
    raw.diagnostics.errors.length === 1 &&
    raw.diagnostics.errors[0].includes('100,000')
  if (!binary && (raw.diagnostics.errors.length || !plot || plot.name === 'const'))
    throw Error(raw.diagnostics.errors[0] || 'Проверьте соединения и опорный узел')
  const vectors = binary ? transient(module, engine, limit) : new Map(plot.vectors.map((v) => [v.name, v]))
  const sweep = Float64Array.from(
    mode === 'op'
      ? [0]
      : vectors.get(
          mode === 'tran'
            ? 'time'
            : mode === 'ac'
              ? 'frequency'
              : plot.vectors.find((v) => v.name.endsWith('-sweep')).name,
        ).real,
  )
  // ngspice can prepend a zero-coordinate operating point before a positive DC sweep.
  // Drop only that extra point, keeping probe samples aligned with the sweep.
  const skip = mode === 'dc' && start > 0 && sweep[0] === 0 && sweep[1] === start ? 1 : 0
  const x = sweep.subarray(skip)
  if (!x.length || x.length > limit || !x.every(Number.isFinite))
    throw Error('Превышен объём расчёта или нет данных')
  if (mode === 'tran' && Math.abs(x.at(-1) - target) > target * 1e-8)
    throw Error('Расчёт не достиг конца интервала')
  if (x.some((v, i) => i > 0 && v < x[i - 1])) throw Error('Нарушен порядок отсчётов')
  if (raw.events.some((event) => event.truncated)) throw Error('Превышен лимит цифровых событий.')
  const time = x.at(-1)
  const lines = channels.map(({ id, key, ref, unit, sign }) => {
    if (unit === 'лог.') {
      const events = raw.events.find((event) => event.name === key)?.points
      if (!events?.length) throw Error('Не найдены цифровые события')
      let j = 0
      const values = x.map((t) => {
        while (j + 1 < events.length && events[j + 1].step <= t) j++
        const bit = events[j].value[0]
        return bit === '0' ? 0 : bit === '1' ? 1 : 0.5
      })
      return { id, unit, values }
    }
    const vector = (name) => (name === '0' ? null : vectors.get(name))
    const a = vector(key),
      b = vector(ref)
    if (a === undefined || b === undefined) throw Error('Нет данных для щупа ' + id)
    const values = x.map((_, index) => {
      const i = index + skip
      const re = ((a ? a.real[i] : 0) - (b ? b.real[i] : 0)) * sign
      const im = (a?.imag?.[i] ?? 0) - (b?.imag?.[i] ?? 0)
      return mode === 'ac' ? Math.hypot(re, im) : re
    })
    if (!values.every(Number.isFinite)) throw Error('Некорректный результат')
    return { id, unit, values }
  })
  for (const event of raw.events ?? []) event.name = labels[event.name] ?? event.name
  for (let offset = 0; offset < x.length; offset += 8192) {
    const end = offset + 8192
    const block = {
      offset,
      total: x.length,
      x: x.slice(offset, end),
      lines: lines.map((l) => ({ ...l, values: l.values.slice(offset, end) })),
    }
    send('samples', block, [block.x.buffer, ...block.lines.map((l) => l.values.buffer)])
  }
  send('events', { events: raw.events ?? [] })
  return time
}
