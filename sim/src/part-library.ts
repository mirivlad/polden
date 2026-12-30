import { setupKiCad,setupSupplier } from './import-parts'
import { coefficientNames, coefficients, type Part, type Contact, type Behavior } from '../../components/part'
import {
  stockParts,
  validatePart,
  roleOf,
  roles,
  directionNames,
  ratingNames,
  passportRows,
  matches,
  samePinout,
} from './parts'
import { symbol } from './symbols'
import type { Project, Point } from './project'

const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
const dialog = el('catalog') as HTMLDialogElement
const designer = el('designer') as HTMLDialogElement
const storage = 'polden.parts.v1'
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const n = document.createElement(tag)
  n.textContent = text
  return n
}
function compare(list: Part[]) {
  const panel = el('part-detail')
  panel.replaceChildren()
  const [a, b] = list
  if (!a) return
  const values = list.map(passportRows)
  function table(title: string) {
    const t = node('table')
    panel.append(node('h3', title), t)
    return (key: string, cells: string[]) => {
      const row = t.insertRow()
      row.append(node('th', key))
      if (new Set(cells).size > 1) row.className = 'difference'
      for (const value of cells) {
        const td = row.insertCell()
        if (key !== 'Источник') {
          td.textContent = value
          continue
        }
        for (const source of value.split(' · ')) {
          if (td.childNodes.length) td.append(' · ')
          if (!/^https:\/\/[^\s]+$/.test(source)) {
            td.append(source)
            continue
          }
          const a = node('a', 'Открыть источник ↗')
          a.href = source
          a.title = source
          a.target = '_blank'
          a.rel = 'noopener noreferrer'
          td.append(a)
        }
      }
    }
  }
  const row = table('Паспорт')
  for (const name of new Set(values.flatMap((v) => Array.from(v.keys()))))
    row(
      name,
      values.map((v) => v.get(name) ?? '—'),
    )
  const pinRow = table('Выводы по номерам')
  const numbers = new Set(list.flatMap((p) => p.package.pins.map((q) => q.number)))
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const cells = list.map((p) => {
      const pin = p.package.pins.find((q) => q.number === n)
      return pin ? pin.label + ' · ' + directionNames[pin.direction] + ' · ' + roleOf(p, n) : '—'
    })
    pinRow(String(n), cells)
  }
  if (b) {
    const same = a.behavior.kind === b.behavior.kind && a.behavior.kind !== 'reference'
    const read = [a, b].every((p) => ['eprom32x8', 'eeprom32x8'].includes(p.behavior.kind))
    const common =
      Math.max(a.ratings.minV ?? NaN, b.ratings.minV ?? NaN) <=
      Math.min(a.ratings.maxV ?? NaN, b.ratings.maxV ?? NaN)
    el('part-note').textContent = [
      same ? 'Общая функция' : read ? 'Общее чтение 32К × 8' : 'Общая функция не подтверждена',
      samePinout(a, b) ? 'Номера, роли и направления совпадают' : 'Различаются выводы или их функции',
      a.package.name === b.package.name
        ? 'Одинаковое обозначение корпуса'
        : 'Корпуса различаются, проверьте посадочное место',
      common ? 'Диапазоны питания пересекаются' : 'Нет подтверждённого общего питания',
      'Электрическая совместимость и прямая замена не подтверждены.',
    ].join(' · ')
  }
}

export function initParts(
  project: () => Project,
  place: (part: Part, keyboard: boolean) => void,
  download: (data: string, name: string) => void,
  replace: (id: string, part: Part) => void,
) {
  const note = el('part-note')
  let target: string | undefined
  let selected: Part | undefined, baseline: Part | undefined
  let personal: Part[] = []
  let readable = true
  function refresh() {
    const list = el('part-list')
    list.replaceChildren()
    const source = field('part-origin').value
    const inProject = new Map<string, Part>()
    for (const c of project().components)
      if (c.part) {
        const key = JSON.stringify(c.part)
        if (!inProject.has(key) || c.part === selected) inProject.set(key, c.part)
      }
    const groups: Record<string, Part[]> = {
      Штатная: stockParts,
      Личная: personal,
      Проект: [...inProject.values()],
    }
    const found = Object.entries(groups).flatMap(([origin, parts]) =>
      source && source !== origin
        ? []
        : parts
            .filter((p) =>
              matches(
                p,
                field('part-query').value,
                field('part-v').valueAsNumber,
                field('part-ns').valueAsNumber,
                field('part-in').valueAsNumber,
                field('part-out').valueAsNumber,
              ),
            )
            .map((p) => ({ p, origin })),
    )
    if (!found.some((x) => x.p === selected)) selected = found[0]?.p
    for (const { p, origin } of found) {
      const btn = node('button', p.marking)
      btn.setAttribute('aria-pressed', String(selected === p))
      btn.append(
        node('small', p.purpose),
        node('small', origin + ' · ' + p.package.name + ' · v' + p.revision),
      )
      btn.onclick = () => {
        selected = p
        refresh()
      }
      list.append(btn)
    }
    if (!selected) list.textContent = 'Нет подходящих деталей. Измените фильтры.'
    for (const id of ['part-place', 'part-copy', 'part-export', 'part-compare','sup-open'])
      field(id).disabled = !selected && !(baseline && id === 'part-compare')
    el('part-compare').textContent = baseline ? 'Завершить сравнение' : 'Сравнить с…'
    note.textContent = baseline
      ? 'Выберите вторую деталь слева.'
      : 'Входы и выходы включают двунаправленные линии. Неизвестные значения исключаются при фильтрации.'
    const current = project().components.find((c) => c.id === target)
    const swap = field('part-replace')
    swap.hidden = !current?.part || baseline !== current.part
    swap.textContent = 'Заменить ' + (target ?? '')
    swap.disabled =
      !selected ||
      !baseline ||
      JSON.stringify(selected) === JSON.stringify(baseline) ||
      !samePinout(baseline, selected) ||
      !!current?.modelResource
    compare(!selected ? [] : baseline && selected !== baseline ? [baseline, selected] : [selected])
    el('part-detail').parentElement!.scrollTop = 0
  }
  function focus(p?: Part) {
    baseline = undefined
    selected = p
    for (const f of el('part-filters').querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select'))
      f.value = ''
    if (p) field('part-origin').value = personal.includes(p) ? 'Личная' : 'Проект'
    refresh()
  }
  function save(p: Part) {
    if (!readable) throw Error('Запись отключена, чтобы сохранить повреждённую библиотеку.')
    if (
      personal.some(
        (q) => q.marking === p.marking && q.revision === p.revision && q.manufacturer === p.manufacturer,
      )
    )
      throw Error('Такая деталь уже есть. Измените версию или маркировку.')
    const stored = JSON.parse(localStorage.getItem(storage) ?? '[]').map(validatePart)
    if (JSON.stringify(stored) !== JSON.stringify(personal))
      throw Error('Библиотека изменилась в другой вкладке. Откройте каталог заново.')
    if (new Blob([JSON.stringify(p, null, 2)]).size > 256 * 1024)
      throw Error('Размер детали превышает 256 КиБ')
    const next = [p, ...personal]
    localStorage.setItem(storage, JSON.stringify(next))
    personal = next
    focus(p)
  }
  el('part-filters').oninput = refresh
  el('part-compare').onclick = () => {
    baseline = baseline ? undefined : selected
    if (target && baseline) field('part-origin').value = ''
    refresh()
  }
  el('part-replace').onclick = () => {
    if (!target || !selected || field('part-replace').disabled) return
    if (
      !confirm(
        'Заменить ' +
          target +
          ' на ' +
          selected.marking +
          ' с сохранением сетей? Проверьте питание, нагрузку, задержки и корпус.',
      )
    )
      return
    dialog.close()
    replace(target, selected)
  }
  el('part-place').onclick = (e) => {
    dialog.close()
    place(selected!, !e.detail)
  }
  el('part-export').onclick = () => download(JSON.stringify(selected, null, 2), selected!.marking + '.json')
  el('part-close').onclick = () => dialog.close()
  setupKiCad(save)
  setupSupplier(()=>selected,save)
  el('part-new').onclick = () => design(save)
  el('part-copy').onclick = () => design(save, selected)
  el('part-import').onclick = () => field('part-json').click()
  field('part-json').onchange = async () => {
    const file = field('part-json').files?.[0]
    field('part-json').value = ''
    if (!file) return
    try {
      if (file.size > 256 * 1024) throw Error('Размер файла превышает 256 КиБ')
      save(validatePart(JSON.parse(await file.text())))
    } catch (error) {
      note.textContent = String(error)
    }
  }
  const open = (p?: Part, id?: string) => {
    target = id
    dialog.showModal()
    try {
      readable = true
      personal = JSON.parse(localStorage.getItem(storage) ?? '[]').map(validatePart)
      focus(p)
    } catch {
      readable = false
      personal = []
      focus(p)
      note.textContent = 'Не удалось прочитать личную библиотеку. Проверьте хранилище браузера.'
    }
  }
  el('part-open').onclick = () => open()
  return open
}

function design(save: (p: Part) => void, from?: Part) {
  const p: Part = from
    ? structuredClone(from)
    : {
        format: 'polden.part/1',
        marking: '',
        purpose: '',
        manufacturer: 'Не указан',
        source: 'Собственная разработка',
        license: 'Для личного использования',
        revision: '1',
        package: { name: 'DIP', pins: [] },
        sections: [{ name: '1', pins: [], graphics: [] }],
        ratings: { conditions: '' },
        behavior: { kind: 'reference', ports: {} },
      }
  if (from) {
    p.revision += '.1'
    delete p.behavior.verification
  }
  const fields = el('part-fields')
  fields.replaceChildren()
  const error = el('part-error')
  error.textContent = ''
  function input(title: string, value: string, set: (v: string) => void, numeric = false) {
    const label = node('label', title)
    const f = node('input')
    if (numeric) {
      f.type = 'number'
      f.step = 'any'
    } else label.className = 'wide'
    f.value = value
    f.oninput = () => set(f.value)
    label.append(f)
    fields.append(label)
  }
  const names = {
    marking: 'Маркировка',
    purpose: 'Назначение',
    manufacturer: 'Производитель',
    revision: 'Версия',
    source: 'Источник',
    license: 'Лицензия',
  }
  for (const key of Object.keys(names) as (keyof typeof names)[])
    input(names[key], p[key], (v) => (p[key] = v))
  input('Корпус', p.package.name, (v) => (p.package.name = v))
  input('Посадочное место', p.package.footprint ?? '', (v) => (p.package.footprint = v || undefined))
  input('3D-модель', p.package.model3d ?? '', (v) => (p.package.model3d = v || undefined))
  const model = node('select')
  for (const name of Object.keys(roles))
    model.add(new Option(name === 'reference' ? 'Без расчёта' : name, name))
  model.value = p.behavior.kind
  const label = node('label', 'Функция')
  label.className = 'wide'
  label.append(model)
  fields.append(label)
  const parameters = node('div')
  parameters.className = 'wide'
  fields.append(parameters)
  function modelFields() {
    parameters.replaceChildren()
    const keys = coefficients[p.behavior.kind]
    if (!keys) return
    parameters.append(
      node(
        'small',
        p.behavior.kind === 'scr'
          ? 'Задайте Is и Bf для обоих транзисторов и два сопротивления.'
          : 'Задайте все коэффициенты или оставьте пустыми для типовой модели.',
      ),
    )
    for (const key of keys) {
      const label = node('label', coefficientNames[key])
      const f = node('input')
      f.type = 'number'
      f.step = 'any'
      f.value = String(p.behavior.parameters?.[key] ?? '')
      f.oninput = () => {
        const values = (p.behavior.parameters ??= {})
        if (f.value) values[key] = f.valueAsNumber
        else delete values[key]
        if (!Object.keys(values).length) delete p.behavior.parameters
      }
      label.append(f)
      parameters.append(label)
    }
  }
  modelFields()
  for (const key of Object.keys(ratingNames) as (keyof typeof ratingNames)[]) {
    input(
      ratingNames[key],
      String(p.ratings[key] ?? ''),
      (v) => (p.ratings[key] = v ? Number(v) : undefined),
      true,
    )
  }
  input('Условия измерения', p.ratings.conditions, (v) => (p.ratings.conditions = v))
  const units = el('part-unit') as HTMLSelectElement
  const canvas = el('part-canvas') as unknown as SVGSVGElement
  const tool = field('part-tool')
  tool.value = 'pin'
  const redraw = () => (canvas.innerHTML = symbol(p, p.sections[units.selectedIndex]))
  let start: Point | undefined
  const history: Part[] = []
  function checkpoint() {
    history.push(structuredClone(p))
    if (history.length > 50) history.shift()
  }
  function update(i = units.selectedIndex) {
    start = undefined
    units.replaceChildren(...p.sections.map((s, i) => new Option('Секция ' + s.name, String(i))))
    units.selectedIndex = Math.min(i, p.sections.length - 1)
    const s = p.sections[units.selectedIndex]
    el('clear-graphics').onclick = () => {
      checkpoint()
      s.graphics = []
      update()
    }
    const grid = el('pin-grid')
    const table = node('table')
    grid.replaceChildren(table)
    table.insertRow().append(...['№', 'Имя', 'Тип', 'Роль', 'X', 'Y', ''].map((t) => node('th', t)))
    for (const pt of [...s.pins]) {
      const pin = p.package.pins.find((q) => q.number === pt.number)!
      const row = table.insertRow()
      function cell(value: string, set: (v: string) => void, options?: Record<string, string>) {
        const f = options ? node('select') : node('input')
        f.setAttribute('aria-label', table.rows[0].cells[row.cells.length].textContent + ' · ' + pin.number)
        if (options) for (const [v, title] of Object.entries(options)) f.append(new Option(title, v))
        f.value = value
        f.onchange = () => {
          checkpoint()
          set(f.value)
          redraw()
        }
        row.insertCell().append(f)
      }
      const role = () => Object.keys(p.behavior.ports).find((r) => p.behavior.ports[r] === pin.number)
      cell(String(pin.number), (v) => {
        const key = role()
        if (!Number.isInteger(+v) || +v < 1 || p.package.pins.some((q) => q !== pin && q.number === +v)) {
          error.textContent = 'Номер занят или неверен'
          update()
          return
        }
        pin.number = pt.number = +v
        if (key) p.behavior.ports[key] = +v
      })
      cell(pin.label, (v) => (pin.label = v))
      cell(pin.direction, (v) => (pin.direction = v as Contact['direction']), directionNames)
      cell(
        role() ?? '',
        (v) => {
          const key = role()
          if (key) delete p.behavior.ports[key]
          if (v) p.behavior.ports[v] = pin.number
          update()
        },
        { '': '—', ...Object.fromEntries(roles[p.behavior.kind].map((r) => [r, r])) },
      )
      for (const k of ['x', 'y'] as const)
        cell(String(pt[k]), (v) => {
          if (Number.isFinite(+v)) pt[k] = +v
        })
      const remove = node('button', '×')
      remove.onclick = () => {
        checkpoint()
        const key = role()
        if (key) delete p.behavior.ports[key]
        p.package.pins = p.package.pins.filter((q) => q !== pin)
        s.pins = s.pins.filter((q) => q !== pt)
        update()
      }
      row.insertCell().append(remove)
    }
    redraw()
    el('draw-help').textContent =
      'Щелчок ставит вывод или текст. Для фигуры задайте две точки. Шаг 20. Координаты выводов редактируются в таблице.'
  }
  units.onchange = tool.onchange = () => update()
  model.onchange = () => {
    p.behavior = { kind: model.value as Behavior, ports: {} }
    modelFields()
    update()
  }
  el('unit-add').onclick = () => {
    checkpoint()
    p.sections.push({ name: String(p.sections.length + 1), pins: [], graphics: [] })
    update(p.sections.length - 1)
  }
  el('draw-undo').onclick = () => {
    const previous = history.pop()
    if (previous) {
      p.sections = previous.sections
      p.package.pins = previous.package.pins
      p.behavior = previous.behavior
      model.value = p.behavior.kind
      modelFields()
    }
    update()
  }
  canvas.onclick = (e) => {
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(canvas.getScreenCTM()!.inverse())
    const pos = { x: Math.round(point.x / 20) * 20, y: Math.round(point.y / 20) * 20 }
    const s = p.sections[units.selectedIndex]
    if (tool.value === 'pin') {
      checkpoint()
      let number = 1
      while (p.package.pins.some((q) => q.number === number)) number++
      p.package.pins.push({ number, label: 'P' + number, direction: 'passive' })
      s.pins.push({ number, ...pos })
    } else if (tool.value === 'text') {
      const text = prompt('Подпись')
      if (!text) return
      checkpoint()
      s.graphics.push({ type: 'text', text, ...pos })
    } else if (!start) {
      start = pos
      el('draw-help').textContent = 'Начало ' + pos.x + ', ' + pos.y + ' · задайте вторую точку'
      return
    } else {
      checkpoint()
      s.graphics.push({ type: tool.value as 'line' | 'rect' | 'circle', ...start, x2: pos.x, y2: pos.y })
    }
    update()
  }
  el('part-save').onclick = () => {
    try {
      save(validatePart(p))
      designer.close()
    } catch (err) {
      error.textContent = String(err)
    }
  }
  el('part-cancel').onclick = () => designer.close()
  update(0)
  designer.showModal()
}
