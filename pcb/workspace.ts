import { typing, display } from './viewport'

const get = (id: string) => document.getElementById(id) as HTMLInputElement
const defaults: Record<string, string> = {
  trace: 'X',
  move: 'M',
  glide: 'G',
  turn: 'R',
  edit: 'E',
  fit: 'F',
  cycle: 'A',
  flip: 'B',
}
const commands: Record<string, string> = {
  trace: 'Трассировка',
  move: 'Перемещение',
  glide: 'С дорожками',
  turn: 'Поворот',
  edit: 'Свойства',
  fit: 'Вписать',
  cycle: 'Режим трассировки',
  flip: 'Изгиб',
}
const prefs: Record<string, string> = {}
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem('pcb.workspace') || '{}'))
} catch {}
function save() {
  try {
    localStorage.setItem('pcb.workspace', JSON.stringify(prefs))
  } catch {}
}
export function action(e: KeyboardEvent) {
  if (typing(e) || e.shiftKey || e.repeat) return
  return Object.keys(defaults).find((id) => e.code === 'Key' + (prefs['key-' + id] || defaults[id]))
}
function bindings() {
  const list = get('bindings')
  list.replaceChildren()
  for (const [id, key] of Object.entries(defaults)) {
    const value = prefs['key-' + id] || key
    const input = document.createElement('input')
    input.value = value
    input.readOnly = true
    input.onkeydown = (e) => {
      if (!/^Key[A-Z]$/.test(e.code) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      e.preventDefault()
      const v = e.code.slice(-1)
      const other = Object.keys(defaults).find((k) => k !== id && (prefs['key-' + k] || defaults[k]) === v)
      document.querySelector('#keymap [role=alert]')!.textContent = other
        ? 'Уже назначено — ' + commands[other]
        : ''
      if (other) return
      input.value = prefs['key-' + id] = v
      save()
      labels()
    }
    const label = document.createElement('label')
    label.append(commands[id], input)
    list.append(label)
  }
  labels()
}
function labels() {
  for (const id of Object.keys(defaults)) {
    const key = prefs['key-' + id] || defaults[id]
    const command = id === 'edit' ? 'edit-object' : id
    get(command).title = commands[id] + ' · ' + key
    for (const node of document.querySelectorAll('[data-action="' + command + '"]'))
      node.textContent = node.textContent!.replace(/ · [A-Z]$/, ' · ' + key)
  }
}

// Small line drawings share the same 24-unit grid in both toolbars.
const icons: Record<string, string> = {
  new: 'M5 2h10l4 4v16H5z M12 9v9 M8 13h8',
  open: 'M3 19V5h7l2 3h8v3 M3 19l3-8h16l-3 8z',
  save: 'M3 3h15l3 3v15H3z M7 3v6h9V3 M7 21v-8h10v8',
  fit: 'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6 M7 8h10v8H7z',
  pointer: 'M4 3l16 10-8 1-4 7z',
  move: 'M12 2v20 M2 12h20 M9 5l3-3 3 3 M9 19l3 3 3-3 M5 9l-3 3 3 3 M19 9l3 3-3 3',
  glide: 'M2 19h5l5-5h7 M9 6h12l-3-3 M21 6l-3 3 M3 17v4 M20 12v4',
  'add-part': 'M3 5h12v12H3z M7 2v3 M11 2v3 M7 17v3 M11 17v3 M15 16h8 M19 12v8',
  trace: 'M5 17h4l9-10 M1 15h4v4H1z M18 5h4v4h-4z',
  'edit-track': 'M2 19h6l6-6h8 M6 4l4 4 M10 4L6 8 M16 6l2-2 2 2-9 9-3 1 1-3z',
  'draw-outline': 'M3 3h12l6 6v12H3z M3 8h5V3',
  'draw-hole': 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0 M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  'draw-port': 'M3 5h18v14H3z M7 10v4 M12 10v4 M17 10v4',
  measure: 'M3 16L16 3l5 5L8 21z M7 12l3 3 M11 8l2 2 M15 4l3 3',
  'delete-object': 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  'zoom-in': 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0 M15 15l6 6 M6 10h8 M10 6v8',
  'zoom-out': 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0 M15 15l6 6 M6 10h8',
}
export function showInspector() {
  if (!get('right').getClientRects().length) get('toggle-right').click()
}
export function workspace(redraw: () => void) {
  for (const [id, path] of Object.entries(icons)) {
    const b = get(id)
    b.title = b.title || b.textContent!
    b.setAttribute('aria-label', b.title)
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>'
  }
  get('restore-keys').onclick = () => {
    for (const key of Object.keys(defaults)) delete prefs['key-' + key]
    document.querySelector('#keymap [role=alert]')!.textContent = ''
    save()
    bindings()
  }
  bindings()
  const theme = () => {
    document.body.classList.toggle('dark', prefs.theme === 'dark')
    get('theme').textContent = prefs.theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'
  }
  theme()
  get('theme').onclick = () => {
    prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark'
    save()
    theme()
  }
  for (const side of ['left', 'right']) {
    const handle = document.querySelector<HTMLElement>('[data-side="' + side + '"]')!
    new ResizeObserver(() =>
      handle.style.setProperty('--panel-height', get(side).clientHeight + 'px'),
    ).observe(get(side))
    const size = (n: number) => {
      document.body.style.setProperty(
        '--' + side,
        Math.max(side === 'left' ? 160 : 244, Math.min(n, innerWidth * 0.3, 520)) + 'px',
      )
    }
    if (+prefs[side]) size(+prefs[side])
    handle.onpointerdown = (e) => {
      handle.setPointerCapture(e.pointerId)
      const start = get(side).offsetWidth
      handle.onpointermove = (ev) => size(start + (ev.clientX - e.clientX) * (side === 'left' ? 1 : -1))
      handle.onlostpointercapture = () => {
        handle.onpointermove = null
        prefs[side] = String(get(side).offsetWidth)
        save()
      }
    }
    const key = 'toggle-' + side
    document.body.classList.toggle(key, prefs[key] === '1')
    get(key).onclick = () => {
      prefs[key] = document.body.classList.toggle(key) ? '1' : '0'
      save()
    }
  }
  for (const id of [
    'step',
    'units',
    'layer',
    'snap',
    'front',
    'backside',
    'airwires',
    'show-grid',
    'bodies',
    'silk',
    'refs',
    'values',
  ]) {
    const node = get(id)
    const check = node.type === 'checkbox'
    if (check && id in prefs) node.checked = prefs[id] === '1'
    else if (node instanceof HTMLSelectElement && Array.from(node.options).some((o) => o.value === prefs[id]))
      node.value = prefs[id]
    node.onchange = () => {
      if (node instanceof HTMLSelectElement) node.blur()
      prefs[id] = check ? String(+node.checked) : node.value
      save()
      units()
      redraw()
    }
  }
  function units() {
    for (const o of (get('step') as unknown as HTMLSelectElement).options) {
      if (!o.hasAttribute('value')) o.value = o.textContent!
      o.textContent = String(display(+o.value))
    }
  }
  units()
  for (const id of ['part', 'net']) {
    const list = get(id === 'part' ? 'ref' : 'net') as unknown as HTMLSelectElement
    get('find-' + id).oninput = () => {
      const q = get('find-' + id).value.toLowerCase()
      for (const o of list.options) o.hidden = !o.text.toLowerCase().includes(q)
    }
  }
  get('import-board').onclick = () => get('from-kicad').click()
  get('rules-view').onclick = () => {
    showInspector()
    get('copper').setAttribute('open', '')
    get('clearance').focus()
  }
  document.addEventListener('click', (e) => {
    if (!(e.target as Element).matches('nav summary')) return
    const panel = (e.target as HTMLElement).nextElementSibling as HTMLElement
    panel.style.transform = ''
    requestAnimationFrame(() => {
      if (panel.isConnected)
        panel.style.transform =
          'translateX(' + Math.min(0, innerWidth - panel.getBoundingClientRect().right - 6) + 'px)'
    })
  })
}
