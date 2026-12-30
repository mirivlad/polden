import { portControls } from './port-ui'
import { analyzer, analyzing } from './logic-analyzer'
import type { diskSession } from './disk-ui'
import { paintRetro, debugRetro, keyboardControls } from './retro-ui'
import type { RetroFrame } from './z80'
import { display, retro, poweredModel } from './catalog'
import { controls } from './live'
import type { Frame as AVRFrame } from './avr'
import type { PicoFrame } from './pico'
import type { Project } from './project'
import { powerBlock } from './power-block'
import { harmonics, type Data } from './measure'
type Frame = AVRFrame | PicoFrame

const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
type Input = { id: string; value: number }
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ')

function thermalControls(project: Project, enqueue: (input: Input) => void) {
  const panel = el('inputs').querySelector('section')!
  const plots = project.components
    .filter((c) => c.model === 'HEAT')
    .map((part) => {
      const box = document.createElement('div')
      box.className = 'heat-controls'
      const title = document.createElement('h3')
      title.textContent = part.id + ' · Нагреватель'
      const label = document.createElement('label')
      label.textContent = 'Температура среды, °C'
      const input = document.createElement('input')
      input.type = 'number'
      input.min = '0'
      input.max = '60'
      input.step = 'any'
      input.required = true
      input.value = String(part.params.ambient)
      input.onchange = () => {
        if (input.reportValidity()) enqueue({ id: part.id + '.ambient', value: input.valueAsNumber })
      }
      label.append(input)
      const fault = document.createElement('button')
      fault.textContent = 'Отказ датчика'
      fault.setAttribute('aria-pressed', 'false')
      fault.onclick = () => {
        const active = fault.getAttribute('aria-pressed') !== 'true'
        fault.setAttribute('aria-pressed', String(active))
        fault.textContent = active ? 'Восстановить датчик' : 'Отказ датчика'
        enqueue({ id: part.id + '.fault', value: Number(active) })
      }
      const reading = document.createElement('p')
      const plot = document.createElement('canvas')
      plot.width = 400
      plot.height = 156
      plot.setAttribute('aria-label', 'Температура за 8 с, оранжевая полоса показывает нагрев')
      const ctx = plot.getContext('2d')!
      const points: { t: number; temp: number; on: boolean }[] = []
      const legend = document.createElement('small')
      legend.textContent = 'Температура за 8 с · оранжевым отмечен нагрев'
      box.append(title, label, fault, reading, plot, legend)
      panel.append(box)
      return (load: Frame['heat'][number], t: number, hz: number) => {
        reading.textContent =
          load.temperature.toFixed(2) +
          ' °C  ·  ' +
          display(load.power, 'Вт') +
          '\nTEMP  ' +
          load.voltage.toFixed(3) +
          ' В' +
          (load.edge
            ? '\nEN ' + (load.edge.power ? '↑' : '↓') + ' ' + display(load.edge.cycle / hz, 'с')
            : '')
        if (points.length && t - points.at(-1)!.t < 0.02) return
        points.push({ t, temp: load.temperature, on: load.power > 0 })
        while (points[0].t < t - 8) points.shift()
        const temps = points.map((p) => p.temp)
        const low = Math.floor(Math.min(...temps) - 0.5)
        const high = Math.ceil(Math.max(...temps) + 0.5)
        ctx.clearRect(0, 0, 400, 156)
        ctx.fillStyle = '#486579'
        ctx.font = '21px sans-serif'
        ctx.fillText(high + '°', 3, 21)
        ctx.fillText(low + '°', 3, 123)
        ctx.fillText('−8 с', 3, 153)
        ctx.beginPath()
        for (const point of points) {
          const x = 398 - (t - point.t) * 42
          ctx.lineTo(x, 120 - ((point.temp - low) / (high - low)) * 110)
          if (point.on) {
            ctx.fillStyle = '#db6416'
            ctx.fillRect(x - 1, 136, 2, 9)
          }
        }
        ctx.strokeStyle = '#00776a'
        ctx.lineWidth = 3
        ctx.stroke()
      }
    })
  return (frame: Frame) => {
    frame.heat.forEach((load, i) => plots[i](load, frame.cycles / frame.hz, frame.hz))
  }
}

export type DeviceFrame = Frame | RetroFrame
export function paintDevice(frame: DeviceFrame) {
  if ('terminals' in frame) return paintRetro(frame)
  for (const load of frame.heat) {
    const part = document.querySelector('[data-id="' + load.id + '"]')!
    part.classList.toggle('heating', load.power > 0)
    part.querySelector('.temperature')!.textContent = load.temperature.toFixed(1) + ' °C'
  }
  for (const screen of frame.screens) {
    document
      .querySelectorAll('[data-id="' + screen.id + '"] .lcd-line')
      .forEach((line, i) => (line.textContent = screen.lines[i]))
  }
  for (const [id, value] of Object.entries(frame.levels)) {
    const part = document.querySelector('[data-id="' + id + '"]')!
    part.classList.toggle('high', value === 1)
    const label = part.querySelector('[data-level]')
    if (label) label.textContent = value < 0 ? 'Z' : String(value)
  }
}

export function power(
  project: Project,
  disks: ReturnType<typeof diskSession>,
  plot: (data?: Data, frame?: DeviceFrame) => void,
  status: (s: string, error?: boolean) => void,
  leave: () => void,
) {
  const z80 = project.components.some((c) => poweredModel(c) && retro.includes(c.model))
  const cpu = project.components.some(poweredModel)
  const rv = project.components.some((c) => c.model === 'PICO2')
  const pico = rv || project.components.some((c) => c.model === 'PICO')
  const address = field('address')
  address.min = String(pico ? 0x20000000 : 256)
  address.max = String(rv ? 0x20081fff : pico ? 0x20041fff : 2303)
  if (!address.validity.valid) address.value = address.min
  field('breakpoint').step = rv ? '4' : '2'
  field('breakpoint').max = String(rv ? 0x20081ffc : pico ? 0x20041ffe : 32766)
  const tick = field('z-tick')
  tick.hidden = !z80
  el('z-debug').hidden = !z80
  const probeAddress = () => parseInt(field('z-address').value, 16) || 0
  const stopAddress = () =>
    z80
      ? /^[0-9a-f]{1,4}$/i.test(field('z-break').value)
        ? parseInt(field('z-break').value, 16)
        : NaN
      : field('breakpoint').valueAsNumber
  const play = field('play'),
    step = field('advance')
  let worker: Worker | undefined, controller: AbortController | undefined
  const scope = z80
    ? analyzer(() => worker?.postMessage({ inspect: true, address: probeAddress(), analyze: true }))
    : undefined
  const drives = project.components.some((c) => c.model === 'FLOPPY')
  let disk: ReturnType<typeof disks.controls> | undefined
  let ports: ReturnType<typeof portControls> | undefined
  let paused = false,
    busy = false,
    timer = 0,
    failed = false
  const queue: Input[] = []
  const generator = project.components.find((c) => c.lab && c.model === 'Vsin')
  let frequency = generator?.params.frequency
  const meter = el('meter')
  const latest = new Map<string, string>()
  let block: ReturnType<typeof powerBlock>
  const list = el('journal').querySelector('ol')!
  const note = el('live-note')
  el('debug').hidden = !cpu || z80
  el('log-title').textContent = z80
    ? 'Z80 · HEX'
    : pico
      ? rv
        ? 'Pico 2 · RISC-V'
        : 'RP2040 · Pico'
      : cpu
        ? 'ATmega328P'
        : 'Журнал действий'
  el('leave').textContent = '⏻ Выключить'
  const update = () => {
    ports?.pause(paused)
    play.textContent = paused ? '▶ Продолжить' : 'Ⅱ Пауза'
    play.disabled = failed
    step.disabled = failed || !paused || busy
    tick.disabled = step.disabled
    el('inputs').inert = failed
  }
  function stop() {
    clearTimeout(timer)
    controller?.abort()
    worker?.terminate()
    worker = undefined
    queue.length = 0
  }
  function error(message: string) {
    stop()
    failed = true
    update()
    status(message, true)
    note.textContent = message
  }
  function enqueue(input: Input) {
    if (failed) return
    if (queue.length >= 128) {
      error('Слишком много непринятых действий. Нажмите «Сброс».')
      return
    }
    queue.push(input)
  }
  function done(time: number) {
    el('elapsed').textContent = display(time, 'с')
    busy = false
    update()
    if (!paused) timer = window.setTimeout(() => advance(false), cpu ? 16 : 70)
  }
  async function advance(single: boolean, oneTick = false) {
    if (failed || busy) return
    busy = true
    update()
    const input = queue.shift()
    if (worker) {
      worker.postMessage({
        analyze: analyzing(),
        address: z80 ? probeAddress() : address.valueAsNumber,
        input,
        contacts: ports?.input(),
        step: single,
        tick: oneTick,
        breakpoint: stopAddress(),
      })
    } else {
      const current = controller!
      try {
        const data = await block(current.signal, input)
        if (current.signal.aborted) return
        const time = data.x.at(-1)!
        if (input) {
          const c = project.components.find((c) => c.id === input.id)!
          const units: Record<string, string> = { Vsin: 'Гц', V: 'В', R: 'Ом', POT: '%', SENSOR: 'В' }
          if (units[c.model] || c.model === 'S')
            latest.set(
              input.id,
              c.model === 'S' ? (input.value ? 'Вкл' : 'Выкл') : display(input.value, units[c.model]),
            )
          const row = document.createElement('li')
          row.textContent = display(data.x[0], 'с') + ' · ' + input.id + ' → ' + input.value
          list.append(row)
          if (list.children.length > 100) list.firstElementChild!.remove()
          list.scrollTop = list.scrollHeight
        }
        if (generator && input?.id === generator.id) frequency = input.value
        if (frequency) {
          meter.replaceChildren()
          for (const line of data.lines.filter((l) => l.unit === 'В' && !l.id.startsWith('@'))) {
            const result = harmonics(data.x, line.values, frequency)
            const item = document.createElement('p')
            item.textContent =
              line.id +
              ' · ' +
              (result
                ? display(result.amplitude, 'В') +
                  ' · Кг (2–5) ' +
                  result.thd.toLocaleString('ru', { maximumFractionDigits: 4 }) +
                  ' %'
                : 'Нужно больше отсчётов или полный период')
            meter.append(item)
          }
        }
        plot(data)
        for (const [id, value] of latest) {
          const node = document.querySelector('[data-id="' + id + '"] .nominal')
          if (node) node.textContent = value
        }
        done(time)
      } catch (err) {
        if (!current.signal.aborted) error((err as Error).message)
      }
    }
  }
  function reset() {
    stop()
    scope?.clear()
    latest.clear()
    frequency = generator?.params.frequency
    meter.replaceChildren()
    plot()
    list.replaceChildren()
    note.textContent = ''
    for (const id of ['memory', 'gpio', 'registers', 'elapsed']) el(id).textContent = ''
    failed = paused = busy = false
    if (z80) {
      field('z-break').oninput = () => field('z-break').reportValidity()
      keyboardControls(project, enqueue)
      if (drives) disk = disks.controls(reset)
      controller = new AbortController()
      ports = portControls(project, controller.signal)
      const monitor = el('rgb-panel')
      if (monitor) {
        const panel = el('inputs')
        panel.querySelector('section')!.prepend(monitor)
        panel.scrollTop = 0
      }
      for (const id of ['z-warning', 'z-trace', 'z-reg', 'z-memory']) el(id).textContent = ''
    } else controls(project, enqueue)
    if (
      !cpu &&
      project.components.some((c) => c.lab && ['V', 'Vsin', 'R'].includes(c.model)) &&
      !el('inputs').querySelector('section')!.childElementCount
    )
      el('inputs').querySelector('section')!.replaceChildren()
    status('Питание включено · модельное время')
    if (!cpu) {
      block = powerBlock(project)
      controller = new AbortController()
      for (const c of project.components.filter((c) => c.lab && ['Vsin', 'R', 'V'].includes(c.model))) {
        const label = document.createElement('label')
        label.textContent =
          c.id + (c.model === 'R' ? ' · Нагрузка, Ом' : c.model === 'V' ? ' · Питание, В' : ' · Частота, Гц')
        const input = document.createElement('input')
        input.type = 'number'
        input.dataset.source = c.id
        input.value = String(c.params.frequency ?? c.params.value)
        input.onchange = () => {
          if (input.valueAsNumber > 0) enqueue({ id: c.id, value: input.valueAsNumber })
        }
        label.append(input)
        el('inputs').querySelector('section')!.append(label)
      }
      void advance(false)
      return
    }
    busy = true
    update()
    const thermal = thermalControls(project, enqueue)
    const active = (worker = new Worker(z80 ? 'z80-worker.js' : 'avr-worker.js', { type: 'module' }))
    const inspect = () => active.postMessage({ analyze: analyzing(), inspect: true, address: probeAddress() })
    active.onerror = (e) => {
      if (active === worker) error(e.message)
    }
    active.onmessage = ({ data }) => {
      if (active !== worker) return
      if (data.error) return error(data.error)
      const frame: DeviceFrame = data.frame
      if ('waveform' in frame && frame.waveform) scope?.update(frame.waveform)
      if (data.inspect) {
        if ('terminals' in frame) debugRetro(frame, inspect)
        else el('memory').textContent = hex(frame.sram)
        return
      }
      if (data.stopped) {
        paused = true
        status('Точка останова')
      }
      plot(undefined, frame)
      if ('terminals' in frame) {
        debugRetro(frame, inspect)
        disk?.(frame.disk, data.patches)
        ports?.paint(frame.audio)
        done(frame.cycles / frame.hz)
        return
      }
      thermal(frame)
      el('registers').textContent =
        'PC 0x' +
        frame.pc.toString(16) +
        ' · ' +
        frame.cycles +
        ' т.\n' +
        (frame.registers instanceof Uint32Array
          ? Array.from(
              frame.registers,
              (r, i) => (rv ? 'x' : 'R') + i + ' ' + r.toString(16).padStart(8, '0'),
            ).join(' ')
          : 'R0–R31\n' + hex(frame.registers)) +
        '\nUART ' +
        frame.serial +
        (frame.sample
          ? '\nADC' +
            frame.sample.channel +
            ' · ' +
            frame.sample.code +
            ' · ' +
            frame.sample.voltage.toFixed(3) +
            ' В\n' +
            frame.sample.cycle +
            ' т.'
          : '')
      const memory = () => {
        if (pico) {
          el('memory').textContent = hex(frame.sram)
          return
        }
        const offset = Math.min(2047, Math.max(0, field('address').valueAsNumber - 256 || 0))
        el('memory').textContent = hex(frame.sram.slice(offset, offset + 32))
      }
      address.oninput = pico
        ? () => active.postMessage({ inspect: true, address: address.valueAsNumber })
        : memory
      memory()
      el('gpio').textContent = frame.trace
        .slice(-24)
        .reverse()
        .map((e) => e.cycle + ' ' + e.pin.toUpperCase() + ' ' + (e.value === -1 ? 'Z' : e.value))
        .join('\n')
      done(frame.cycles / frame.hz)
    }
    active.postMessage({
      analyze: analyzing(),
      address: z80 ? probeAddress() : address.valueAsNumber,
      project,
      media: drives ? disks.media : undefined,
      breakpoint: stopAddress(),
    })
  }
  play.onclick = () => {
    paused = !paused
    clearTimeout(timer)
    status(paused ? 'Пауза' : 'Питание включено')
    if (!paused) void advance(false)
    update()
  }
  tick.onclick = () => void advance(true, true)
  step.onclick = () => void advance(true)
  el('reset').onclick = reset
  el('leave').onclick = () => {
    stop()
    el('debug').hidden = true
    scope?.dispose()
    tick.hidden = el('z-debug').hidden = true
    field('z-address').oninput = null
    field('z-filter').onchange = null
    field('address').oninput = null
    el('log-title').textContent = 'Журнал действий'
    el('leave').textContent = '← К схеме'
    play.disabled = false
    meter.replaceChildren()
    leave()
  }
  reset()
}
