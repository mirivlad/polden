import { labelLimit, pinPositions, next, type Project, type Component } from './project'
import { roleOf } from './parts'

// Named nets are explicit schematic objects. Previewing a pin map never changes them.
export function editPinLabels(p: Project, c: Component, edit: (change: (p: Project) => void) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#pin-labels')!
  const form = dialog.querySelector('form')!
  dialog.querySelector('h2')!.textContent = c.id + ' · ' + (c.part?.marking ?? 'Метки выводов')
  const rows = form.querySelector('div')!
  rows.replaceChildren()
  const labels = new Map(p.labels.filter((l) => l.at).map((l) => [l.at!, l.text]))
  const names = new Set(['VCC', 'GND', ...labels.values()])
  dialog.querySelector('datalist')!.replaceChildren(...Array.from(names, (n) => new Option(n, n)))
  const points = pinPositions(c, p)
  const inputs = new Map<string, HTMLInputElement>()
  const pins = c.part
    ? [...c.part.package.pins]
        .sort((a, b) => a.number - b.number)
        .map((q) => ({ role: roleOf(c.part!, q.number), title: q.number + ' · ' + q.label }))
    : points.map((pt) => ({ role: pt.key.split('.')[1], title: pt.key.split('.')[1].toUpperCase() }))
  for (const pin of pins) {
    const key = c.id + '.' + pin.role
    const label = document.createElement('label')
    label.textContent = pin.title
    const input = document.createElement('input')
    input.setAttribute('list', 'pin-names')
    input.maxLength = 32
    input.name = pin.role
    input.value = labels.get(key) ?? ''
    input.placeholder = 'Без метки'
    inputs.set(key, input)
    label.append(input)
    rows.append(label)
  }
  const problem = dialog.querySelector('output')!
  const list = dialog.querySelector<HTMLDetailsElement>('#pin-list')!
  const sequence = dialog.querySelector<HTMLTextAreaElement>('#pin-sequence')!
  const apply = dialog.querySelector<HTMLButtonElement>('#pin-apply')!
  const fields = [...inputs.values()]
  list.open = false
  list.hidden = !c.part
  function sync() {
    sequence.value = fields.map((f) => f.value.trim() || '–').join(' ')
  }
  sync()
  let pending = false
  rows.oninput = () => {
    pending = false
    sync()
  }
  sequence.oninput = () => {
    pending = true
  }
  const valid = /^[\p{L}\p{N}_+./-]{1,32}$/u
  apply.onclick = () => {
    const names = sequence.value.trim().split(/\s+/)
    if (names.length !== fields.length || names.some((s) => s !== '–' && !valid.test(s))) {
      problem.textContent =
        'Нужно меток: ' + fields.length + ' · введено: ' + names.length + '. Проверьте имена сетей.'
      return
    }
    names.forEach((s, i) => (fields[i].value = s === '–' ? '' : s))
    problem.textContent = ''
    sync()
    pending = false
    list.open = false
  }
  problem.textContent = ''
  form.onsubmit = (e) => {
    e.preventDefault()
    if (pending) {
      list.open = true
      problem.textContent = 'Сначала нажмите «Заполнить поля» для проверки списка.'
      return
    }
    const changes = points.filter(({ key }) => inputs.get(key)!.value.trim() !== (labels.get(key) ?? ''))
    for (const { key } of changes) {
      const name = inputs.get(key)!.value.trim()
      if (name && !valid.test(name)) {
        problem.textContent = 'Недопустимое имя сети у ' + key
        inputs.get(key)!.focus()
        return
      }
    }
    const count =
      p.labels.length +
      changes.reduce((n, { key }) => n + Number(!!inputs.get(key)!.value.trim()) - Number(labels.has(key)), 0)
    if (count > labelLimit) {
      problem.textContent = 'В проекте допускается до ' + labelLimit + ' меток'
      return
    }
    if (
      changes.length &&
      !confirm(
        'Изменить метки выводов ' +
          c.id +
          '? Одинаковые имена соединят цепи. Существующие провода сохранятся.',
      )
    )
      return
    edit((copy) => {
      for (const { key, x, y } of changes) {
        const text = inputs.get(key)!.value.trim()
        const previous = copy.labels.find((l) => l.at === key)
        if (!text) copy.labels = copy.labels.filter((l) => l.at !== key)
        else if (previous) previous.text = text
        else copy.labels.push({ id: next(copy, 'NET'), at: key, x, y, text })
      }
    })
    dialog.close()
  }
  form.querySelector<HTMLButtonElement>('button[type=button]')!.onclick = () => dialog.close()
  dialog.showModal()
}
