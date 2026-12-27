import { catalog, display, number } from './catalog'
import { networks } from './circuit'
import { serialize, type Project } from './project'
import { decode, digest, makeModel, readModel, resource, spiceText, type Resource } from './resources'
import { parseSpice } from './spice'

const prefix = 'polden-sim:library:'
const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement

// A selection becomes a copy. Nets with a connection outside it must remain accessible.
function selection(p: Project, ids: Set<string>) {
  const parts = p.components.filter((c) => ids.has(c.id))
  if (!parts.length || parts.length > 32 || parts.some((c) => !['R', 'L', 'C'].includes(c.model)))
    throw Error(
      'Выделите на листе от 1 до 32 резисторов, конденсаторов или катушек. Используйте Shift или рамку.',
    )
  const nets = networks(p)
  const groups = new Map<string, string[]>()
  for (const [pin, n] of nets) {
    if (!pin.includes('.')) continue
    const pins = groups.get(n) ?? []
    pins.push(pin)
    groups.set(n, pins)
  }
  const names = new Map<string, HTMLInputElement>()
  const rows = el('block-nodes')
  rows.replaceChildren()
  function entry(name: string, value: string) {
    const label = document.createElement('label')
    label.textContent = name
    const input = document.createElement('input')
    input.defaultValue = value
    label.append(input)
    rows.append(label)
    return input
  }
  for (const [n, pins] of groups) {
    const inside = pins.filter((pin) => ids.has(pin.split('.')[0]))
    if (!inside.length) continue
    const input = entry(inside.join(' · '), 'p' + (names.size + 1))
    input.required = inside.length === 1 || inside.length !== pins.length
    input.pattern = '[a-z][a-z0-9]{0,15}'
    if (input.required) input.parentElement!.prepend('• ')
    input.placeholder = 'Внутренний узел'
    names.set(n, input)
  }
  const values = parts.map((c) => entry(c.id, display(c.params.value, catalog[c.model].unit)))
  return () => {
    const external = [...names.values()].map((input) => input.value).filter(Boolean)
    const map = new Map<string, string>()
    let serial = 0
    for (const [n, input] of names) {
      let key = input.value
      if (!key)
        do {
          key = 'n' + ++serial
        } while (external.includes(key))
      map.set(n, key)
    }
    const node = (pin: string) => map.get(nets.get(pin)!)!
    return {
      type: 'SUBCKT',
      pins: external,
      parts: parts.map((c, i) => {
        const value =
          values[i].value === values[i].defaultValue
            ? c.params.value
            : number(values[i].value, catalog[c.model].unit)
        if (!(value > 0 && value <= 1e12)) throw Error('Проверьте номинал ' + c.id)
        return { id: c.model + (i + 1), a: node(c.id + '.a'), b: node(c.id + '.b'), value }
      }),
    }
  }
}

export function initLibrary(
  current: () => Project,
  selected: () => Set<string>,
  edit: (action: (p: Project) => void) => void,
  place: (r: Resource, keyboard: boolean) => void,
  download: (text: string, name: string) => void,
) {
  const dialog = el('library-dialog') as HTMLDialogElement
  const form = el('library-form') as HTMLFormElement
  const list = el('library-list')
  const status = (text: string, error = false) => {
    el('library-message').textContent = text
    el('library-message').classList.toggle('error', error)
    if (error) el('library-message').scrollIntoView({ block: 'nearest' })
  }
  let create: ReturnType<typeof selection> | undefined
  function save(r: Resource) {
    const key = prefix + r.sha256
    if (localStorage.getItem(key)) throw Error('Эта модель уже есть в личной библиотеке.')
    localStorage.setItem(key, JSON.stringify(r))
    refresh()
    status('Сохранено в этом браузере. Для переноса добавьте модель в проект.')
    dialog.scrollTop = 0
  }
  function row(r: Resource, origin: string) {
    const m = readModel(r)
    const item = document.createElement('div')
    const info = document.createElement('span')
    const title = document.createElement('strong')
    title.textContent = r.name.slice(0, -5) + ' · ' + r.version + ' · ' + r.sha256.slice(0, 8)
    const note = document.createElement('small')
    note.textContent =
      origin +
      ' · ' +
      (m.type === 'SUBCKT'
        ? 'Выводы ' + m.pins.join(', ')
        : m.type + ' · Is ' + m.Is + ' А · ' + (m.type === 'D' ? 'N ' + m.N : 'Bf ' + m.Bf))
    const source = document.createElement('small')
    source.textContent = r.source + ' · ' + r.license
    info.append(title, note, source)
    item.append(info)
    function button(text: string, action: (e: MouseEvent) => void) {
      const b = document.createElement('button')
      b.textContent = text
      b.onclick = (e) => {
        try {
          action(e)
        } catch (err) {
          status((err as Error).message, true)
        }
      }
      item.append(b)
    }
    button('На лист', (e) => {
      dialog.close()
      place(r, !e.detail)
    })
    if (!current().resources.some((other) => other.sha256 === r.sha256))
      button('В проект', () => {
        const p = current()
        serialize({ ...p, resources: [...p.resources, r] })
        edit((copy) => copy.resources.push(r))
        refresh()
        status('Модель добавлена. Выберите её в свойствах нужного компонента.')
      })
    button('SPICE ↓', () => download(spiceText(r), r.name.slice(0, -5) + '.lib'))
    if (origin === 'Из проекта') button('В личную', () => save(r))
    if (origin === 'Личная')
      button('Удалить', () => {
        if (!confirm('Удалить из личной библиотеки? Копии в проектах сохранятся.')) return
        localStorage.removeItem(prefix + r.sha256)
        refresh()
      })
    list.append(item)
  }
  let generation = 0
  async function refresh() {
    const token = ++generation
    form.hidden = true
    list.hidden = false
    list.replaceChildren()
    status('')
    try {
      const builtin = await makeModel(
        '2N3904',
        '1',
        'TO-92 · 1 Э, 2 Б, 3 К · Полдень по onsemi 2N3904/D · DC 1–10 мА',
        'GPL-3.0-or-later',
        { type: 'NPN', Is: 1.8e-14, Bf: 170 },
      )
      if (token !== generation) return
      row(builtin, 'Встроенная')
      const known = new Set([builtin.sha256])
      for (const key of Object.keys(localStorage).filter((k) => k.startsWith(prefix))) {
        try {
          const r = resource.parse(JSON.parse(localStorage.getItem(key)!))
          if (r.type !== 'model' || key !== prefix + r.sha256 || (await digest(decode(r))) !== r.sha256)
            throw Error()
          if (token !== generation) return
          row(r, 'Личная')
          known.add(r.sha256)
        } catch {
          status('В личной библиотеке есть повреждённая запись. Она пропущена.', true)
        }
      }
      for (const r of current().resources)
        if (r.type === 'model' && !known.has(r.sha256)) row(r, 'Из проекта')
    } catch (err) {
      status((err as Error).message, true)
    }
  }
  el('library').onclick = () => {
    dialog.showModal()
    dialog.scrollTop = 0
    refresh()
  }
  function start(fromSheet: boolean) {
    ++generation
    form.reset()
    form.hidden = true
    list.hidden = false
    try {
      create = fromSheet ? selection(current(), selected()) : undefined
      el('block-fields').hidden = !fromSheet
      el('spice-fields').hidden = fromSheet
      field('spice-file').required = !fromSheet
      if (!fromSheet) el('block-nodes').replaceChildren()
      list.hidden = true
      form.hidden = false
      status('')
      field('library-name').focus()
    } catch (err) {
      status((err as Error).message, true)
    }
  }
  el('from-sheet').onclick = () => start(true)
  el('import-spice').onclick = () => start(false)
  el('cancel-library').onclick = () => refresh()
  form.onsubmit = async (e) => {
    e.preventDefault()
    const token = ++generation
    try {
      const file = field('spice-file').files?.[0]
      if (file && file.size > 4096) throw Error('Файл SPICE больше 4 КиБ.')
      const data = create ? create() : parseSpice(await file!.text())
      const r = await makeModel(
        field('library-name').value.trim(),
        field('library-version').value,
        field('library-source').value,
        field('library-license').value,
        data,
      )
      if (token === generation && dialog.open && !form.hidden) save(r)
    } catch (err) {
      status(
        err instanceof Error && err.name !== 'ZodError'
          ? err.message
          : 'Проверьте название, параметры, число и имена выводов.',
        true,
      )
    }
  }
}
