import { blockOf, type Project, type Component, serialize } from './project'
import { decode, digest, encode, modelLimit, readModel, resourceLimit } from './resources'

const el = (id: string) => document.getElementById(id)!
const input = (id: string) => el(id) as HTMLInputElement
type Edit = (action: (p: Project) => void) => void

export function modelPicker(p: Project, c: Component, edit: Edit) {
  const label = document.createElement('label')
  label.textContent = 'Модель компонента'
  const select = document.createElement('select')
  if (c.model !== 'X') select.add(new Option('Встроенная', ''))
  for (const r of p.resources) {
    if (r.type !== 'model') continue
    const m = readModel(r)
    if (
      m.type === 'SUBCKT'
        ? c.model === 'X' && m.pins.join() === blockOf(p, c).pins.join()
        : m.type === (c.model === 'Q' ? 'NPN' : c.model === 'X' ? null : 'D')
    )
      select.add(new Option(r.name + ' · ' + r.version + ' · ' + r.sha256.slice(0, 8), r.id))
  }
  select.add(new Option('Файлы проекта…', '+'))
  select.value = c.modelResource ?? ''
  select.onchange = () => {
    if (select.value === '+') {
      select.value = c.modelResource ?? ''
      el('files').click()
      return
    }
    if (
      c.model === 'X' &&
      !confirm('Заменить подсхему и применить номиналы новой версии? Провода и щупы сохранятся.')
    ) {
      select.value = c.modelResource!
      return
    }
    edit((copy) => {
      const part = copy.components.find((part) => part.id === c.id)!
      if (select.value) part.modelResource = select.value
      else delete part.modelResource
      if (part.model === 'X')
        part.params = Object.fromEntries(blockOf(copy, part).parts.map((x) => [x.id, x.value]))
    })
  }
  label.append(select)
  return label
}

export function initFiles(
  current: () => Project,
  edit: Edit,
  download: (bytes: BlobPart, name: string) => void,
) {
  const dialog = el('assets') as HTMLDialogElement
  const form = el('attach') as HTMLFormElement
  const file = input('attachment')
  const submit = input('attach-submit')
  const list = dialog.querySelector('section')!
  const message = (text: string, error = false) => {
    el('file-message').textContent = text
    el('file-message').classList.toggle('error', error)
  }
  function refresh() {
    const p = current()
    const size = p.resources.reduce((sum, r) => sum + r.size, 0)
    const version = p.resources.some((r) => r.type === 'model' && readModel(r).type === 'SUBCKT') ? 3 : 2
    el('file-summary').textContent = size
      ? 'Формат .psim v' +
        version +
        ' · ' +
        size.toLocaleString('ru') +
        ' байт из 1 МиБ. Скачайте проект вместе с файлами.'
      : 'Пока нет вложений. С первым файлом проект перейдёт в .psim v2 или v3. Для открытия понадобится новая версия СИМ.'
    list.replaceChildren()
    for (const r of p.resources) {
      const row = document.createElement('div')
      const info = document.createElement('span')
      const title = document.createElement('strong')
      const metadata = document.createElement('small')
      const usage = document.createElement('small')
      const owners = p.components.filter((c) => c.modelResource === r.id).map((c) => c.id)
      title.textContent = r.name + ' · ' + r.version + ' · ' + r.sha256.slice(0, 8)
      title.title = 'SHA-256 ' + r.sha256
      metadata.textContent = [r.source, r.license, r.size.toLocaleString('ru') + ' байт'].join(' · ')
      usage.textContent =
        r.type === 'image'
          ? 'Двоичный образ'
          : (readModel(r).type === 'D'
              ? 'Диод'
              : readModel(r).type === 'SUBCKT'
                ? 'Подсхема'
                : 'Транзистор NPN') +
            ' · ' +
            (owners.join(', ') || 'Не назначена')
      info.append(title, metadata, usage)
      const save = document.createElement('button')
      save.textContent = 'Скачать'
      save.setAttribute('aria-label', 'Скачать ' + r.name)
      save.onclick = () => download(decode(r), r.name)
      const remove = document.createElement('button')
      remove.textContent = 'Удалить'
      remove.setAttribute('aria-label', 'Удалить ' + r.name)
      remove.disabled = !!owners.length
      if (owners.length) usage.textContent += ' · Сначала смените модель в свойствах.'
      remove.onclick = () => {
        if (!confirm('Удалить «' + r.name + '» из проекта?')) return
        edit((copy) => {
          copy.resources = copy.resources.filter((item) => item.id !== r.id)
        })
        refresh()
        message('Файл удалён. После закрытия окна можно отменить действие.')
      }
      row.append(info, save, remove)
      list.append(row)
    }
  }
  el('files').onclick = () => {
    form.reset()
    refresh()
    message('')
    dialog.showModal()
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    const f = file.files?.[0]
    if (!f || submit.disabled) return
    message('Проверяем файл…')
    const p = current()
    const type = /\.json$/i.test(f.name) ? 'model' : 'image'
    const source = input('file-source').value.trim()
    const version = input('file-version').value.trim()
    const license = input('file-license').value.trim()
    submit.disabled = true
    try {
      if (f.name.length > 120) throw Error('Сократите имя файла до 120 символов.')
      if (!/\.(json|bin)$/i.test(f.name)) throw Error('Выберите файл .json или .bin.')
      if (!source || !version || !license) throw Error('Укажите версию, источник и условия распространения.')
      if (!f.size) throw Error('Выбран пустой файл.')
      if (type === 'model' && f.size > modelLimit) throw Error('Модель больше 4 КиБ.')
      if (p.resources.length >= 64 || p.resources.reduce((sum, r) => sum + r.size, f.size) > resourceLimit)
        throw Error('В проекте допустимо до 64 вложений общим размером до 1 МиБ.')
      const bytes = new Uint8Array(await f.arrayBuffer())
      const sha256 = await digest(bytes)
      if (!dialog.open || current() !== p || file.files?.[0] !== f) return
      if (p.resources.some((r) => r.sha256 === sha256)) throw Error('Такой файл уже есть в проекте.')
      const r = {
        id: 'r' + sha256.slice(0, 32),
        type,
        name: f.name,
        version,
        source,
        license,
        size: f.size,
        sha256,
        data: encode(bytes),
      } as const
      serialize({ ...p, resources: [...p.resources, r] })
      edit((copy) => copy.resources.push(r))
      refresh()
      form.reset()
      message(
        type === 'model'
          ? 'Модель добавлена. Выберите её в свойствах компонента.'
          : 'Образ добавлен в проект.',
      )
    } catch (e) {
      message((e as Error).message, true)
    } finally {
      submit.disabled = false
    }
  }
}
