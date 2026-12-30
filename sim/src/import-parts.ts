import { importSymbol, readSymbols } from '../../components/kicad'
import type { Part } from '../../components/part'
import { symbol, extent } from './symbols'
import { directionNames } from './parts'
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
