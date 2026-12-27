import { catalog, display, number } from './catalog'
import { canVary, serialize, type Project, type Variant } from './project'

const el = (id: string) => document.getElementById(id)!

export function initVariants(
  current: () => Project,
  edit: (action: (p: Project) => void) => void,
  run: (v: Variant) => void,
) {
  const dialog = el('variant-dialog') as HTMLDialogElement
  const list = el('variant-list')
  const form = el('variant-form') as HTMLFormElement
  const title = el('variant-name') as HTMLInputElement
  const inputs = el('variant-values')
  const message = el('variant-message')

  function refresh() {
    const p = current()
    form.hidden = true
    list.hidden = false
    list.replaceChildren()
    message.textContent = ''
    const parts = new Map(p.components.filter(canVary).map((c) => [c.id, catalog[c.model].unit]))
    for (const [index, v] of (p.variants ?? []).entries()) {
      const row = document.createElement('div')
      const info = document.createElement('span')
      const name = document.createElement('strong')
      name.textContent = v.name
      info.append(name, document.createElement('br'))
      info.append(
        Object.entries(v.values)
          .map(([id, value]) => id + ' = ' + display(value, parts.get(id)))
          .join(' · '),
      )
      row.append(info)
      function action(label: string, handler: () => void) {
        const button = document.createElement('button')
        button.textContent = label
        button.onclick = handler
        row.append(button)
      }
      action('Пуск', () => {
        dialog.close()
        run(v)
      })
      action('Изменить', () => show(index))
      action('Удалить', () => {
        if (!confirm('Удалить вариант «' + v.name + '»?')) return
        edit((copy) => {
          copy.variants!.splice(index, 1)
          if (!copy.variants!.length) delete copy.variants
        })
        refresh()
      })
      list.append(row)
    }
    const add = document.createElement('button')
    add.textContent = 'Новый вариант…'
    add.className = 'active'
    add.disabled = !parts.size || p.variants?.length === 32
    add.onclick = () => show()
    list.append(add)
    if (!parts.size) message.textContent = 'Сначала добавьте R, L, C или независимый источник.'
    else if (add.disabled) message.textContent = 'В проекте уже 32 варианта.'
    dialog.scrollTop = 0
  }
  function show(index?: number) {
    const p = current()
    const saved = index === undefined ? undefined : p.variants![index]
    title.value = saved?.name ?? ''
    list.hidden = true
    form.hidden = false
    message.textContent = ''
    inputs.replaceChildren()
    const fields = p.components.filter(canVary).map((c) => {
      const unit = catalog[c.model].unit
      const label = document.createElement('label')
      label.textContent = c.id + (c.model.endsWith('sin') ? ' · амплитуда' : '')
      const input = document.createElement('input')
      input.placeholder = display(c.params.value, unit)
      if (saved && Object.hasOwn(saved.values, c.id)) input.value = String(saved.values[c.id])
      label.append(input)
      inputs.append(label)
      return { input, c, unit }
    })
    form.onsubmit = (e) => {
      e.preventDefault()
      try {
        const values = Object.fromEntries(
          fields
            .filter(({ input }) => input.value.trim())
            .map(({ input, c, unit }) => {
              const value = number(input.value, unit)
              if (!Number.isFinite(value) || Math.abs(value) > 1e12) throw Error('Проверьте значение ' + c.id)
              return [c.id, value]
            }),
        )
        const variants = [...(p.variants ?? [])]
        variants[index ?? variants.length] = { name: title.value.trim(), values }
        if (!title.value.trim()) throw Error('Введите название варианта.')
        serialize({ ...p, variants })
        edit((copy) => (copy.variants = variants))
        refresh()
      } catch (error) {
        message.textContent = (error as Error).message
        message.scrollIntoView({ block: 'nearest' })
      }
    }
    title.focus()
  }
  el('variant-cancel').onclick = refresh
  el('variants').onclick = () => {
    dialog.showModal()
    refresh()
  }
}
