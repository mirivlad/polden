import type { Project } from './project'

const headings = {
  description: 'Описание',
  assembly: 'Сборка',
  startup: 'Запуск',
  operation: 'Управление',
  verification: 'Проверка',
}
const keys = Object.keys(headings) as (keyof typeof headings)[]
const form = document.querySelector<HTMLFormElement>('#passport')!
export function showPassport(p: Project, edit: (change: (p: Project) => void) => void) {
  const bom = document.querySelector<HTMLDetailsElement>('#bom')!
  const body = bom.querySelector('tbody')!
  body.replaceChildren()
  for (const c of p.components) {
    if (c.lab || !c.part) continue
    const row = body.insertRow()
    for (const value of [c.id, c.part.marking, c.part.package.name, c.part.revision])
      row.insertCell().textContent = value
  }
  bom.hidden = !body.rows.length
  const fields = keys.map((key) => {
    const label = document.createElement('label')
    label.textContent = headings[key]
    const input = document.createElement('textarea')
    input.name = key
    input.maxLength = 4000
    input.value = p.passport?.[key] ?? ''
    label.append(input)
    return label
  })
  form.querySelector('div')!.replaceChildren(...fields)
  form.onsubmit = (e) => {
    e.preventDefault()
    const values = Object.fromEntries(
      Array.from(new FormData(form), ([k, v]) => [k, String(v).trim()]).filter(([, v]) => v),
    )
    edit((copy) => {
      if (Object.keys(values).length) copy.passport = values
      else delete copy.passport
    })
    form.closest('dialog')!.close()
  }
}
export function instructions(p: Project) {
  const panel = document.getElementById('instructions')!
  panel.hidden = !p.passport
  panel.replaceChildren()
  for (const key of keys) {
    const value = p.passport?.[key]
    if (!value) continue
    const h = document.createElement('strong')
    h.textContent = headings[key]
    panel.append(h, document.createTextNode(value))
  }
}
