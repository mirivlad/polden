import { display } from './catalog'
import type { Project } from './project'
import { matrix, joystick } from './contacts'
import type { RetroFrame } from './z80'

const layout = (model: string) => (model === 'MATRIX' ? matrix : joystick)
export function contactFace(id: string, model: string) {
  const cols = model === 'MATRIX' ? 5 : 4
  const dx = cols === 5 ? 50 : 44
  const dy = cols === 5 ? 32 : 44
  const keys = layout(model)
  return (
    keys
      .map((label, i) => {
        const x = 24 + ((i % cols) - (cols - 1) / 2) * dx
        const y = (Math.floor(i / cols) - (keys.length / cols - 1) / 2) * dy - 8
        return `<g transform="translate(${x} ${y})" data-contact="${id}.${i}"><rect x="-20" y="-13" width="40" height="26" rx="4"/><text y="5" text-anchor="middle">${label}</text></g>`
      })
      .join('') + `<text class="name" x="24" y="${cols === 5 ? 145 : 73}" text-anchor="middle">${id}</text>`
  )
}

const keyboardCodes = matrix.map(
  (k) =>
    ({ '⇧': 'ShiftLeft', '␣': 'Space', '↵': 'Enter', Sym: 'ShiftRight' })[k] ??
    (/\d/.test(k) ? 'Digit' : 'Key') + k,
)
const joystickCodes = [
  'ArrowRight',
  'ArrowLeft',
  'ArrowDown',
  'ArrowUp',
  'ControlRight',
  'Numpad3',
  'Numpad6',
  'Numpad2',
]

// Keep contact edges between worker blocks. Apply simultaneous keydowns together.
// A click shorter than one block must still produce a sampled press.
export function portControls(project: Project, signal: AbortSignal) {
  const panel = document.querySelector<HTMLElement>('#inputs section')!
  const group = document.createElement('div')
  const sources = new Map<string, string>()
  const pending = new Map<string, boolean[]>()
  const codes = new Map<string, string>()
  function change(source: string, id?: string) {
    const old = sources.get(source)
    if (old === id) return
    if (id) sources.set(source, id)
    else sources.delete(source)
    const value = !!id
    const key = (id ?? old)!
    if ([...sources.values()].filter((x) => x === key).length !== Number(value)) return
    const queue = pending.get(key) ?? []
    if (queue.length > 8) queue.splice(1, 2)
    queue.push(value)
    pending.set(key, queue)
    for (const node of document.querySelectorAll('[data-contact="' + key + '"]'))
      node.setAttribute('aria-pressed', String(value))
  }
  for (const c of project.components.filter((c) => ['MATRIX', 'KEMP'].includes(c.model))) {
    const box = document.createElement('div')
    box.className = 'contact-grid ' + c.model
    const title = document.createElement('strong')
    title.textContent = c.id + ' · ' + (c.model === 'MATRIX' ? '8 × 5' : 'Kempston')
    group.append(title, box)
    layout(c.model).forEach((label, i) => {
      const code = (c.model === 'MATRIX' ? keyboardCodes : joystickCodes)[i]
      const key = c.id + '.' + i
      if (!codes.has(code)) codes.set(code, key)
      const button = document.createElement('button')
      button.textContent = label
      button.title = code
      button.dataset.contact = key
      button.setAttribute('aria-pressed', 'false')
      button.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          change('button:' + e.code, key)
        }
      }
      box.append(button)
    })
  }
  if (group.childElementCount) {
    const hint = document.createElement('p')
    hint.textContent =
      'Удерживайте мышью или с клавиатуры. Shift + щелчок фиксирует кнопку. Стрелки и правый Ctrl — джойстик.'
    group.append(hint)
    document.addEventListener(
      'pointerdown',
      (e) => {
        const target = (e.target as Element).closest<HTMLElement>('[data-contact]')
        const key = target?.dataset.contact
        if (!target || !key || e.button !== 0) return
        e.preventDefault()
        if (e.shiftKey) {
          const source = 'hold:' + key
          change(source, sources.has(source) ? undefined : key)
        } else {
          target.setPointerCapture(e.pointerId)
          change('pointer:' + e.pointerId, key)
        }
      },
      { signal },
    )
    const lift = (e: PointerEvent) => change('pointer:' + e.pointerId)
    window.addEventListener('pointerup', lift, { signal })
    window.addEventListener('pointercancel', lift, { signal })
    window.addEventListener(
      'keydown',
      (e) => {
        if (
          e.defaultPrevented ||
          e.metaKey ||
          e.altKey ||
          (e.ctrlKey && e.code !== 'ControlRight') ||
          (e.target as Element).closest?.('input,textarea,select,dialog,canvas')
        )
          return
        if ((e.target as Element).closest?.('button') && ['Space', 'Enter'].includes(e.code)) return
        const key = codes.get(e.code)
        if (!key) return
        e.preventDefault()
        change(e.code, key)
      },
      { signal },
    )
    window.addEventListener(
      'keyup',
      (e) => {
        change(e.code)
        change('button:' + e.code)
      },
      { signal },
    )
    window.addEventListener(
      'blur',
      () => {
        for (const source of sources.keys()) change(source)
      },
      { signal },
    )
  }
  const sounds = new Map<string, HTMLOutputElement>()
  const registers = new Map<string, HTMLElement>()
  let context: AudioContext | undefined
  let playing: string | undefined
  let oscillator: OscillatorNode | undefined, gain: GainNode | undefined
  let paused = false
  const listen = new Map<string, HTMLButtonElement>()
  function mute() {
    if (gain) gain.gain.value = 0
  }
  signal.addEventListener('abort', () => {
    if (context) void context.close()
  })
  for (const c of project.components.filter((c) => c.model === 'AUDIO')) {
    const box = document.createElement('div')
    box.className = 'tone-meter'
    const level = document.createElement('output')
    const button = document.createElement('button')
    button.textContent = 'Слушать'
    button.setAttribute('aria-pressed', 'false')
    button.onclick = () => {
      mute()
      if (!context) {
        context = new AudioContext()
        oscillator = context.createOscillator()
        gain = context.createGain()
        oscillator.type = 'square'
        gain.gain.value = 0
        oscillator.connect(gain).connect(context.destination)
        oscillator.start()
      }
      playing = playing === c.id ? undefined : c.id
      if (playing && context.state !== 'running')
        void context.resume().catch(() => {
          // A reset may close this context while resume is pending.
          if (signal.aborted || playing !== c.id) return
          playing = undefined
          mute()
          button.setAttribute('aria-pressed', 'false')
          button.textContent = 'Звук недоступен · повторить'
        })
      for (const [id, b] of listen) {
        b.setAttribute('aria-pressed', String(id === playing))
        b.textContent = id === playing ? 'Выключить звук' : 'Слушать'
      }
    }
    sounds.set(c.id, level)
    listen.set(c.id, button)
    box.append(level, button)
    group.append(box)
  }
  for (const c of project.components.filter((c) => c.model === 'PSG')) {
    const pre = document.createElement('pre')
    registers.set(c.id, pre)
    group.append(pre)
  }
  panel.prepend(group)
  return {
    input() {
      const values = []
      for (const [id, q] of pending) {
        values.push({ id, value: Number(q.shift()) })
        if (!q.length) pending.delete(id)
      }
      return values
    },
    pause(value: boolean) {
      paused = value
      if (value) mute()
    },
    paint(audio: RetroFrame['audio']) {
      if (!audio) return
      for (const chip of audio.chips) {
        const pre = registers.get(chip.id)!
        pre.textContent =
          chip.id +
          ' · ' +
          display(chip.masterHz, 'Гц') +
          '\n' +
          [0, 4, 8, 12]
            .map(
              (i) =>
                'R' +
                i.toString(16).toUpperCase() +
                ' ' +
                Array.from(chip.regs.slice(i, i + 4), (x) =>
                  x.toString(16).toUpperCase().padStart(2, '0'),
                ).join(' '),
            )
            .join('\n')
      }
      for (const meter of audio.meters) {
        const chip = audio.chips.find((c) => c.id === meter.chip)!
        const tone = meter.tone ?? chip.channels[meter.channel]
        const value = tone.unsupported
          ? tone.unsupported + ' вне модели'
          : display(tone.hz, 'Гц') + ' · ' + tone.peak + '/15'
        sounds.get(meter.id)!.textContent =
          meter.chip + ' · ' + (meter.tone ? 'Q' + meter.channel : 'ABC'[meter.channel]) + ' · ' + value
        const caption = document.querySelector('[data-id="' + meter.id + '"] .tone-value')
        if (caption) caption.textContent = value
        if (playing === meter.id && gain && oscillator && !paused) {
          const audible = tone.hz >= 20 && tone.hz < 20000
          gain.gain.value = audible ? (0.04 * tone.peak) / 15 : 0
          if (audible) oscillator.frequency.value = tone.hz
        }
      }
    },
  }
}
