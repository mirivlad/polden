import { contactFace } from './port-ui'
import { catalog, retroSize, display } from './catalog'
import { pinPositions, type Component, type Project } from './project'
import { hex, type RetroFrame } from './z80'

const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement

export function retroPart(c: Component, p: Project, selected: boolean) {
  const [width, h] = retroSize(c.model)
  const w = width - 14
  const legs = pinPositions({ ...c, turn: 0, x: 0, y: 0 }, p)
    .map(({ x, y }, i) => {
      const role = catalog[c.model].pins[i]
      const label =
        (c.model === 'SCAN' && ['reset', 'int', 'req'].includes(role) ? '/' : '') + role.toUpperCase()
      return `<path d="M${x} ${y}h${x < 0 ? 14 : -14}" stroke="currentColor"/><text class="chip-pin" x="${x < 0 ? 6 - w : w - 6}" y="${y + 4}" text-anchor="${x < 0 ? 'start' : 'end'}">${label}</text>`
    })
    .join('')
  const a = c.params
  const id = c.id
  let face = ''
  if (c.model === 'FLOPPY')
    face = `<text class="name" text-anchor="middle" y="-35">${id}</text><text text-anchor="middle" y="-12">TRD · A–D</text><text class="disk-position" text-anchor="middle" y="12"></text><text class="disk-activity" text-anchor="middle" y="36"></text>`
  else if (c.model === 'SCAN')
    face = `<text class="name" text-anchor="middle" y="-10">${id}</text><text text-anchor="middle" y="12">256 × 192</text>`
  else if (c.model === 'MATRIX' || c.model === 'KEMP') face = contactFace(id, c.model)
  else if (c.model === 'AUDIO')
    face = `<text class="name" x="16" y="-9" text-anchor="middle">${id}</text><text class="tone-value" x="16" y="16" text-anchor="middle">Измеритель тона</text>`
  else if (c.model === 'RGB') {
    face = `<rect x="-128" y="-132" width="290" height="218" rx="6" fill="#0b2028"/>
      <foreignObject x="-124" y="-128" width="282" height="210"><canvas xmlns="http://www.w3.org/1999/xhtml" class="rgb-screen"></canvas></foreignObject>
      <text class="name" x="16" y="110" text-anchor="middle">${id} · RGBI</text>
      <text class="rgb-status" x="16" y="132" text-anchor="middle">PCLK ↑ · HS и VS активны при 0</text>`
  } else if (c.model === 'ZGEN') {
    face =
      '<text text-anchor="middle" class="name" x="-14" y="-10">' +
      id +
      '</text><text text-anchor="middle" x="-14" y="12">' +
      display(a.frequency, 'Гц') +
      '</text>'
  } else if (c.model === 'TTY' || c.model === 'ZIO') {
    face = `<rect x="-119" y="-97" width="270" height="156" rx="6" fill="#112d36"/>
      ${Array.from({ length: 6 }, (_, i) => `<text class="tty-line" x="-106" y="${-73 + 22 * i}"></text>`).join('')}
      <text class="name" text-anchor="middle" x="16" y="88">${id} · OUT ${hex(a.outputPort ?? a.port, 2)}h</text>`
    if (c.model === 'ZIO')
      face += '<text x="16" y="120" text-anchor="middle">IN ' + hex(a.port, 2) + 'h · ASCII</text>'
  } else {
    const center = ['ROM', 'RAM'].includes(c.model) ? 16 : 0
    const caption =
      c.model === 'TAP'
        ? 'A · D · CTRL'
        : c.model === 'Z80'
          ? 'Z80 · ' + display(a.frequency, 'Гц')
          : c.model === 'DEC'
            ? 'Адрес'
            : c.model === 'KEY'
              ? 'IN ' + hex(a.port, 2) + 'h'
              : c.model === 'ROM'
                ? c.firmware
                  ? 'ПЗУ · BIN'
                  : 'Нет ПЗУ'
                : 'ОЗУ'
    face = `<g text-anchor="middle" transform="translate(${center} 0)">
      <text class="name" y="-13">${id}</text><text class="chip-pin" y="11">${caption}</text>
      ${c.model === 'KEY' ? '<path stroke="currentColor" fill="none" stroke-width="2" d="M-25 23H25V45H-25ZM-18 30H-10M-4 30H4M10 30H18M-14 38H14"/>' : ''}
      ${c.model === 'Z80' ? '<text class="chip-pin" data-pc y="35"></text>' : ''}</g>`
  }
  return `<g data-id="${id}" class="component retro ${selected ? 'selected' : ''}" transform="translate(${c.x} ${c.y}) rotate(${90 * c.turn})">
   <rect class="chip" x="${-w}" y="${-h}" width="${2 * w}" height="${2 * h}" rx="7"/>${legs}${face}</g>`
}

function paintMonitor(frame: RetroFrame) {
  const panel = el('rgb-panel')
  if (!panel) return
  const screen = document.querySelector<HTMLCanvasElement>('#sheet .rgb-screen')
  const status = document.querySelector('.rgb-status')
  const picture = frame.picture
  if (!picture || !screen || !status || screen.dataset.ready === String(picture.serial ?? 0)) return
  const { pixels, width, height, message, horizontal, vertical } = picture
  const frequency = 'HS ' + display(horizontal, 'Гц') + ' · VS ' + display(vertical, 'Гц')
  const title = message || width + ' × ' + height + ' · ' + frequency
  panel.querySelector('output')!.textContent = title
  status.textContent = title
  screen.dataset.ready = String(picture.serial ?? 0)
  if (message) return
  screen.width = width
  screen.height = height
  const ctx = screen.getContext('2d')!
  const image = ctx.createImageData(width, height)
  for (const [j, color] of pixels.entries()) {
    const level = color & 8 ? 255 : 200
    image.data[4 * j] = color & 2 ? level : 0
    image.data[4 * j + 1] = color & 4 ? level : 0
    image.data[4 * j + 2] = color & 1 ? level : 0
    image.data[4 * j + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  const copy = panel.querySelector('canvas')!
  copy.width = width
  copy.height = height
  copy.getContext('2d')!.putImageData(image, 0, 0)
}
export function paintRetro(frame: RetroFrame) {
  paintMonitor(frame)
  if (frame.disk) {
    const { unit, track, side, sector, read, written } = frame.disk
    const station = document.querySelector('[data-id="' + frame.disk.id + '"]')
    if (station) {
      station.querySelector('.disk-position')!.textContent =
        (unit < 0 ? '—' : 'ABCD'[unit]) + ' · ' + track + '/' + side + '/' + sector
      station.querySelector('.disk-activity')!.textContent = 'Чт ' + read + ' · Зп ' + written
    }
  }
  const pc = document.querySelector('[data-pc]')
  if (pc) pc.textContent = 'PC ' + hex(frame.pc)
  for (const t of frame.terminals) {
    document.querySelectorAll('[data-id="' + t.id + '"] .tty-line').forEach((line, i) => {
      line.textContent = (t.lines[i] ?? '') + (i === t.lines.length - 1 && t.lines[i].length < 24 ? '▌' : '')
    })
  }
}

export function keyboardControls(p: Project, enqueue: (input: { id: string; value: number }) => void) {
  const panel = el('inputs').querySelector('section')!
  panel.replaceChildren()
  for (const { id } of p.components.filter((c) => c.model === 'KEY' || c.model === 'ZIO')) {
    const label = document.createElement('label')
    label.textContent = id + ' · Клавиатура ASCII'
    const input = document.createElement('input')
    input.id = 'keys-' + id
    input.placeholder = 'Нажмите клавишу…'
    input.autocomplete = 'off'
    input.onkeydown = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.key === 'Tab') return
      const value =
        e.key === 'Enter'
          ? 13
          : e.key === 'Backspace'
            ? 8
            : e.key === 'Escape'
              ? 27
              : e.key.length === 1
                ? e.key.charCodeAt(0)
                : 0
      if (!value) return
      e.preventDefault()
      if (value > 127) {
        input.placeholder = 'Выберите раскладку EN'
        return
      }
      enqueue({ id, value })
      input.placeholder = e.key + ' · ' + hex(value, 2) + 'h'
    }
    input.oninput = () => {
      // pasted text
      for (const char of input.value.slice(0, 128))
        if (char.charCodeAt(0) < 128) enqueue({ id, value: char.charCodeAt(0) })
      input.value = ''
    }
    label.append(input)
    panel.append(label)
  }
  const help = document.createElement('p')
  help.textContent = 'Щёлкните клавиатуру на схеме или поле ввода. Цифры и буквы поступают в порт сразу.'
  if (panel.childElementCount) panel.append(help)
  if (p.components.some((c) => c.model === 'RGB')) {
    const monitor = document.createElement('div')
    monitor.id = 'rgb-panel'
    monitor.innerHTML =
      '<strong>RGBI</strong><canvas class="rgb-screen" aria-label="Изображение RGBI"></canvas><output>Ожидание синхронизации</output>'
    panel.prepend(monitor)
  }
  const map = document.createElement('pre')
  map.id = 'z-map'
  panel.append(map)
}

export function debugRetro(frame: RetroFrame, inspect?: () => void) {
  const r = frame.registers
  const reg = (i: number) => hex(r[i])
  el('z-map').textContent = 'Карта адресов · HEX\n' + frame.map.join('\n')
  el('z-reg').textContent = [
    'PC ' + hex(frame.pc) + '  ' + (frame.halted ? 'HALT · ' : '') + frame.bus,
    'AF ' + reg(0) + '   BC ' + reg(1),
    'DE ' + reg(2) + '   HL ' + reg(3),
    'IX ' + reg(4) + '   IY ' + reg(5),
    'SP ' + reg(6) + '   IR ' + reg(7),
    'IM ' + (r[12] & 255) + '   IFF ' + ((r[12] >> 8) & 1) + '/' + ((r[12] >> 9) & 1),
    'SZ5H3PNC ' + (r[0] & 255).toString(2).padStart(8, '0'),
    frame.cycles + ' т.',
  ].join('\n')
  const memory = () => {
    const addr = field('z-address').validity.valid ? parseInt(field('z-address').value, 16) : NaN
    const base = frame.memoryBase ?? 0
    if (frame.memoryBase !== undefined && addr !== base) return
    const rows = []
    for (let i = addr; i < Math.min(65536, addr + 32); i += 8)
      rows.push(
        hex(i) + '  ' + Array.from(frame.memory.subarray(i - base, i - base + 8), (n) => hex(n, 2)).join(' '),
      )
    el('z-memory').textContent = rows.join('\n')
  }
  field('z-address').oninput =
    frame.memoryBase === undefined
      ? memory
      : () => {
          if (field('z-address').validity.valid) inspect?.()
        }
  memory()
  el('z-warning').textContent = frame.warning
  const bus = () => {
    const filter = field('z-filter').value
    el('z-trace').textContent = frame.trace
      .filter((e) => !filter || filter.split(',').includes(e.kind))
      .slice(-32)
      .reverse()
      .map(
        (e) =>
          hex(e.pc) +
          ' ' +
          e.kind.padEnd(3) +
          ' ' +
          (e.kind === 'INT' ? '----' : hex(e.address)) +
          ' ' +
          (e.driver === 'Z' ? ' Z' : hex(e.data, 2)) +
          ' ' +
          (e.target ? '→' + e.target : e.driver === 'Z' ? '—' : '←' + e.driver) +
          '  ' +
          e.cycle,
      )
      .join('\n')
  }
  field('z-filter').onchange = bus
  bus()
}
