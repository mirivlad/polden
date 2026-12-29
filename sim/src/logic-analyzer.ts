import { display } from './catalog'
import type { Waveform } from './logic-capture'

const el = (id: string) => document.getElementById(id)!
const panel = () => el('logic-analyzer')
export const analyzing = () => !panel().hidden

// Cursors count backwards from the last acquired sample, even as the ring advances.
export function analyzer(inspect: () => void) {
  const button = el('z-analyze')
  const canvas = el('logic-plot') as HTMLCanvasElement
  const scale = el('logic-scale') as HTMLSelectElement
  const rows = el('logic-signals')
  const results = el('logic-results')
  const selectors: HTMLSelectElement[] = []
  let frame: Waveform | undefined
  let a = 16,
    b = 0
  const length = () =>
    Math.min(Number(scale.value), frame ? Math.max(...frame.channels.map((c) => c.values.length)) : 0)
  function draw() {
    const n = length(),
      width = canvas.clientWidth
    if (!frame || !n || !width) return
    const { channels, step, end } = frame
    const clamp = (v: number) => Math.max(0, Math.min(n - 1, v))
    const left = clamp(a),
      right = clamp(b)
    const time = (v: number) => display(v * step, 'с')
    el('logic-time').textContent =
      'A ' + time(end - 1 - left) + '   B ' + time(end - 1 - right) + '   Δt ' + time(Math.abs(left - right))
    el('logic-rate').textContent = 'Сетка ' + time(n / 8) + ' · шина раз в такт CPU · ' + frame.cycles + ' T'
    const ratio = window.devicePixelRatio
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(180 * ratio)) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(180 * ratio)
    }
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, 180)
    ctx.font = '12px monospace'
    ctx.textAlign = 'center'
    const dx = width / n
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = '#30505e'
      ctx.fillRect(Math.floor((i * width) / 8), 0, 1, 180)
    }
    selectors.forEach((select, index) => {
      const c = channels.find((ch) => ch.id === select.value)!
      const data = c.values.subarray(-n)
      const fmt = (v: number) => (v < 0 ? 'Z' : v.toString(16).padStart(c.digits, '0').toUpperCase())
      const y = index * 30 + 15
      let last = -1,
        period = 0
      for (let j = 1; j < c.values.length; j++) {
        if (c.values[j] !== 1 || c.values[j - 1] !== 0) continue
        if (last >= 0) period = j - last
        last = j
      }
      const point = data.length - 1 - right
      results.children[index].textContent =
        (point >= 0 ? fmt(data[point]) : '—') +
        (period && !c.digits ? ' · ' + display(1 / (step * period), 'Гц') : '')
      ctx.beginPath()
      for (let i = 0; i < data.length;) {
        const v = data[i]
        let j = i + 1
        while (j < data.length && data[j] === v) j++
        const x = (n - data.length + i) * dx,
          w = (j - i) * dx
        if (c.digits && v >= 0) {
          const bevel = Math.min(4, w / 3)
          ctx.moveTo(x, y)
          ctx.lineTo(x + bevel, y - 9)
          ctx.lineTo(x + w - bevel, y - 9)
          ctx.lineTo(x + w, y)
          ctx.lineTo(x + w - bevel, y + 9)
          ctx.lineTo(x + bevel, y + 9)
          ctx.closePath()
          if (w > c.digits * 8 + 9) {
            ctx.fillStyle = '#ffdc91'
            ctx.fillText(fmt(v), x + w / 2, y + 4)
          }
        } else {
          const level = y + (v < 0 ? 0 : v ? -8 : 8)
          if (i === 0 || c.digits) ctx.moveTo(x, level)
          else ctx.lineTo(x, level)
          ctx.lineTo(x + w, level)
          if (v < 0 && w > 17) {
            ctx.fillStyle = '#b5cbd6'
            ctx.fillText('Z', x + w / 2, y - 2)
          }
        }
        i = j
      }
      ctx.strokeStyle = c.digits ? '#eec576' : '#69dfbe'
      ctx.lineWidth = 1.5
      ctx.stroke()
    })
    for (const [i, offset] of [left, right].entries()) {
      const x = (n - 1 - offset) * dx
      ctx.fillStyle = i ? '#ffa28f' : '#a7c7ff'
      ctx.fillRect(x, 0, 1.5, 180)
      ctx.fillText(i ? 'B' : 'A', Math.min(width - 5, x + 6), 11)
    }
  }
  function update(data: Waveform) {
    if (!analyzing()) return
    if (!selectors.length) {
      if (data.video) {
        scale.add(new Option('Развёртка RGB', '32768'))
        scale.value = '32768'
      }
      const ids = data.video
        ? data.video.slice(1)
        : data.divide > 1
          ? [
              data.channels[1].id,
              data.channels.find((c) => c.id.endsWith('.Q0'))?.id ?? data.channels[2].id,
              'CLK',
              'MREQ',
              'A',
              'D',
            ]
          : ['CLK', 'M1', 'MREQ', 'RD', 'A', 'D']
      ids.forEach((id, i) => {
        const select = document.createElement('select')
        select.setAttribute('aria-label', 'Сигнал ' + (i + 1))
        for (const c of data.channels) select.add(new Option(c.name, c.id))
        select.value = id
        select.onchange = draw
        selectors.push(select)
        rows.append(select)
        results.append(document.createElement('output'))
      })
    }
    frame = data
    draw()
  }
  function mark(shift: boolean, offset: number) {
    const value = Math.min(length() - 1, Math.max(0, offset))
    if (shift) a = value
    else b = value
    draw()
  }
  canvas.onclick = (e) =>
    mark(e.shiftKey, length() - 1 - Math.floor((e.offsetX * length()) / canvas.clientWidth))
  canvas.onkeydown = (e) => {
    if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return
    e.preventDefault()
    mark(e.shiftKey, Math.min(length() - 1, e.shiftKey ? a : b) + (e.key === 'ArrowRight' ? -1 : 1))
  }
  scale.onchange = draw
  const observer = new ResizeObserver(draw)
  function close() {
    observer.disconnect()
    panel().hidden = true
    button.setAttribute('aria-expanded', 'false')
    frame = undefined
  }
  el('logic-close').onclick = close
  button.onclick = () => {
    if (analyzing()) return close()
    panel().hidden = false
    button.setAttribute('aria-expanded', 'true')
    observer.observe(canvas)
    inspect()
  }
  function clear() {
    frame = undefined
    canvas.width = 0
    results.replaceChildren()
    rows.replaceChildren()
    selectors.length = 0
    scale.querySelector('option[value="32768"]')?.remove()
    el('logic-time').textContent = el('logic-rate').textContent = ''
  }
  return {
    update,
    clear,
    dispose() {
      close()
      clear()
      canvas.onclick = canvas.onkeydown = button.onclick = scale.onchange = el('logic-close').onclick = null
    },
  }
}
