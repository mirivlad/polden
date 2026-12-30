import { readIbis } from '../../components/ibis'
export { readIbis }
import { bindCard, readCard, readRatings } from '../../components/supplier'
import { roles, validatePart } from '../../components/part'
export { bindCard, readCard, readRatings }
import { importSymbol, readSymbols } from '../../components/kicad'
import type { Part } from '../../components/part'
import { symbol, extent } from './symbols'
import { directionNames, ratingNames } from './parts'
export { importSymbol, readSymbols }

async function readFile(file: File) {
  if (file.size > 8 * 1024 * 1024) throw Error('Размер файла превышает 8 МиБ')
  return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
}
export function setupKiCad(save: (part: Part) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#ki-dialog')!
  const form = document.querySelector<HTMLFormElement>('#ki-form')!
  const input = (key: string) => document.querySelector<HTMLInputElement>('#ki-' + key)!
  const library = input('library'),
    choice = document.querySelector<HTMLSelectElement>('#ki-choice')!
  const result = document.getElementById('ki-result')!
  const accept = document.getElementById('ki-save')!
  let symbols: ReturnType<typeof readSymbols> | undefined
  let candidate: Part | undefined
  let revision = 0
  let reading = 0
  function clear() {
    revision++
    accept.hidden = true
    candidate = undefined
    result.textContent = ''
  }
  form.oninput = clear
  document.getElementById('part-kicad')!.onclick = () => dialog.showModal()
  document.getElementById('ki-close')!.onclick = () => dialog.close()
  dialog.onclose = () => {
    clear()
    reading++
    form.reset()
    choice.replaceChildren()
    symbols = undefined
  }
  library.onchange = async () => {
    const current = ++reading
    clear()
    symbols = undefined
    choice.replaceChildren()
    const file = library.files?.[0]
    if (!file) return
    input('source').value = file.name
    input('license').value = ''
    try {
      const text = await readFile(file)
      if (current !== reading) return
      symbols = readSymbols(text)
      for (const name of symbols.keys()) choice.add(new Option(name, name))
    } catch (e) {
      if (current === reading) result.textContent = String(e)
    }
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    clear()
    if (!symbols) return
    const current = revision
    try {
      const file = input('package').files?.[0]
      const mod = file ? await readFile(file) : undefined
      if (current !== revision) return
      const { part, skipped, lineage } = importSymbol(
        symbols,
        choice.value,
        input('source').value,
        input('license').value,
        mod,
      )
      const pkg = part.package
      const lines = [
        lineage.join(' ← ') + ' · ' + part.source + ' · ' + part.license,
        part.ratings.conditions,
        'Посадочное место · ' + (pkg.footprint ?? 'не указано'),
        '3D · ' + (pkg.model3d ?? 'не указана'),
        'Без модели расчёта. Проверьте назначение выводов перед сохранением.',
      ]
      result.textContent = lines.join('\n')
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = 'Что не перенесено'
      details.append(summary, 'Геометрия, стили контактов, параметры площадок. ' + skipped.join(', '))
      result.append(details)
      for (const section of part.sections) {
        const panel = document.createElement('div')
        panel.className = 'ki-section'
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        const top = extent(section).top - 8
        svg.setAttribute('viewBox', [-110, top, 220, -2 * top].join(' '))
        svg.setAttribute('aria-hidden', 'true')
        svg.innerHTML = symbol(part, section)
        const rows = ['Секция ' + section.name]
        for (const { number } of section.pins) {
          const pin = pkg.pins.find((p) => p.number === number)!
          rows.push(
            number +
              ' · ' +
              pin.label +
              ' · ' +
              directionNames[pin.direction] +
              (file ? ' → площадка ' + pin.pad : ''),
          )
        }
        panel.append(svg, rows.join('\n'))
        result.append(panel)
      }
      result.scrollTop = 0
      candidate = part
      accept.hidden = false
    } catch (e) {
      result.textContent = String(e)
    }
  }
  accept.onclick = () => {
    if (!candidate) return
    try {
      save(candidate)
      dialog.close()
    } catch (e) {
      result.textContent = String(e)
    }
  }
}

export function setupSupplier(selected: () => Part | undefined, save: (part: Part) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#sup-dialog')!
  const form = document.querySelector<HTMLFormElement>('#sup-form')!
  const input = (key: string) => document.querySelector<HTMLInputElement>('#sup-' + key)!
  const preview = document.getElementById('sup-preview')!
  const error = document.getElementById('sup-error')!
  const accept = document.getElementById('sup-save')!
  let version = 0
  function reset() {
    version++
    preview.replaceChildren()
    error.textContent = ''
    accept.hidden = true
    accept.onclick = null
  }
  document.getElementById('sup-open')!.onclick = () => {
    const p = selected()
    if (!p) return
    document.getElementById('sup-base')!.textContent =
      p.marking + ' · ' + p.manufacturer + ' · ' + p.source + ' · ' + p.license
    input('revision').value = p.revision + '.1'
    dialog.showModal()
  }
  document.getElementById('sup-close')!.onclick = () => dialog.close()
  form.oninput = reset
  dialog.onclose = () => {
    reset()
    form.reset()
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    reset()
    const p = selected()
    if (!p) return
    const current = version
    try {
      const spice = input('model').files?.[0],
        csv = input('data').files?.[0]
      if (!spice && !csv) throw Error('Выберите модель или таблицу')
      const ibis = csv?.name.toLowerCase().endsWith('.ibs')
      if (ibis && spice) throw Error('Для импорта IBIS оставьте поле SPICE пустым')
      if (ibis && csv && csv.size > 2 * 1024 * 1024) throw Error('Размер IBIS превышает 2 МиБ')
      if (!ibis && [spice, csv].some((f) => f && f.size > 65536)) throw Error('До 64 КиБ на файл')
      const card = spice ? readCard(await readFile(spice)) : undefined
      const buffer = csv ? await readFile(csv) : ''
      const io = ibis ? readIbis(buffer, p) : undefined
      const table = io ?? (csv ? readRatings(buffer, p) : undefined)
      if (version !== current) return
      const copy = structuredClone(p)
      copy.source += ' · ' + input('source').value.trim()
      copy.license += ' · ' + input('license').value.trim()
      copy.revision = input('revision').value
      if (!input('source').value.trim() || !input('license').value.trim())
        throw Error('Заполните источник и лицензию')
      if (copy.revision.trim() === p.revision) throw Error('Нужна новая ревизия копии')
      delete copy.behavior.verification
      const skipped = [...(table?.skipped ?? []), ...(card?.skipped ?? [])]
      if (table) {
        copy.ratings = {
          ...copy.ratings,
          ...table.data,
          conditions: [copy.ratings.conditions, table.data.conditions].filter(Boolean).join(' · '),
        }
        preview.append('Сверены номера и имена всех выводов. ' + table.data.conditions + '\n')
        for (const key of Object.keys(ratingNames) as (keyof typeof ratingNames)[]) {
          if (copy.ratings[key] !== undefined && Object.hasOwn(table.data, key))
            preview.append(
              ratingNames[key] + ' · ' + (p.ratings[key] ?? '—') + ' → ' + copy.ratings[key] + '\n',
            )
        }
      }
      if (io) {
        preview.append('ERC использует общие пороги входов. Ramp не меняет задержки и выходные уровни.\n')
        const detail = document.createElement('details')
        const summary = document.createElement('summary')
        summary.textContent = 'Выводы и модели IBIS · ' + io.lines.length
        detail.append(summary, io.lines.join('\n'))
        preview.append(detail)
      }
      const ports: Record<string, number> = {}
      if (card) {
        const desc =
          card.name +
          ' · ' +
          card.kind.toUpperCase() +
          ' · ' +
          Object.entries(card.parameters)
            .map(([k, v]) => k + '=' + v)
            .join(', ')
        preview.append(desc + '\nСверьте роли с паспортом корпуса. Файл модели не задаёт номера выводов.')
        if (card.kind === 'nmos' || card.kind === 'pmos')
          preview.append(' LEVEL=1, подложка соединена с истоком.')
        if (p.behavior.kind !== 'reference' && p.behavior.kind !== card.kind)
          throw Error('Тип модели отличается от функции детали')
        if (p.package.pins.length !== roles[card.kind].length)
          throw Error('Количество контактов не соответствует модели')
        for (const role of roles[card.kind]) {
          const label = document.createElement('label')
          const select = document.createElement('select')
          select.setAttribute('aria-label', 'Вывод ' + role)
          select.add(new Option('Выберите вывод', ''))
          for (const pin of p.package.pins)
            select.add(new Option(pin.number + ' · ' + pin.label, String(pin.number)))
          if (p.behavior.ports[role]) {
            ports[role] = p.behavior.ports[role]
            select.value = String(ports[role])
            select.disabled = true
          }
          select.onchange = () => {
            ports[role] = Number(select.value)
            error.textContent = ''
          }
          label.append(role, select)
          preview.append(label)
        }
        copy.ratings.conditions = [copy.ratings.conditions, desc].filter(Boolean).join(' · ')
      }
      const confirm = document.createElement('input')
      if (skipped.length) {
        confirm.type = 'checkbox'
        confirm.onchange = () => {
          error.textContent = ''
        }
        const label = document.createElement('label')
        label.append(confirm, 'Согласен пропустить поля · ' + skipped.join(', '))
        preview.append(label)
        copy.ratings.conditions += ' · Пропущены ' + skipped.join(', ')
      }
      accept.hidden = false
      accept.onclick = () => {
        try {
          if (skipped.length && !confirm.checked) throw Error('Проверьте неподдерживаемые поля')
          save(card ? bindCard(copy, card, ports) : validatePart(copy))
          dialog.close()
        } catch (e) {
          error.textContent = e instanceof Error ? e.message : String(e)
        }
      }
    } catch (e) {
      if (version === current) error.textContent = e instanceof Error ? e.message : String(e)
    }
  }
}
