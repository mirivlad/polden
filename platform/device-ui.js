import { append, contents, createDevice, documents, merge, readDevice, restore } from './device.js'
const el = (id) => document.getElementById(id)
const node = (name, text) => {
  const result = document.createElement(name)
  result.textContent = text
  return result
}
let project,
  selected,
  dirty = false
const file = el('file')
const types = '.psim,.ppcb,.fshape,.bin,.rom,.hex,.elf'
function status(text, warn = false) {
  el('status').textContent = text
  el('status').classList.toggle('warn', warn)
}
async function run(action) {
  el('actions').disabled = true
  try {
    await action()
  } catch (error) {
    status(error.message, true)
  } finally {
    el('actions').disabled = false
  }
}
function choose(accept, action, multiple = false) {
  file.value = ''
  file.accept = accept
  file.multiple = multiple
  file.onchange = () => {
    const files = [...file.files]
    if (files.length) run(() => action(files))
  }
  file.click()
}
function download(name, blob) {
  const a = document.createElement('a')
  a.download = name
  a.href = URL.createObjectURL(blob)
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
function button(label, action) {
  const button = node('button', label)
  button.type = 'button'
  button.onclick = action
  return button
}
function show(next, changed, doc) {
  project = next
  dirty = changed
  syncControls()
  const docs = documents(project)
  selected = doc ?? docs.keys().next().value
  const conflicts = [...docs.values()].filter((d) => d.tips.size > 1).length
  const state = conflicts
    ? 'Есть параллельные версии. Сравните их и выберите нужную редакцию.'
    : dirty
      ? 'Изменения в памяти. Скачайте проект перед закрытием.'
      : 'Копия открыта. Все файлы прошли проверку контрольных сумм.'
  status(state, dirty || conflicts > 0)
  el('create').hidden = true
  el('project').hidden = el('save').hidden = el('merge').hidden = false
  el('title').textContent = project.title
  document.title = project.title + ' · Полдень'
  el('documents').replaceChildren()
  el('source').replaceChildren(new Option('Без привязки', ''))
  const labels = new Map()
  for (const [id, d] of docs) {
    const current = d.history.at(-1)
    const item = button(current.name, () => show(project, dirty, id))
    item.setAttribute('aria-current', String(id === selected))
    const details = node('small', d.tips.size > 1 ? 'Конфликт версий' : 'Редакций ' + d.history.length)
    if (d.tips.size > 1) details.className = 'conflict'
    item.append(details)
    el('documents').append(item)
    d.history.forEach((v, i) => {
      const label = v.name + ' · №' + (i + 1)
      labels.set(v.id, label)
      el('source').append(new Option(label, v.id))
    })
  }
  const history = el('history')
  history.replaceChildren()
  const docInfo = docs.get(selected)
  if (!docInfo) {
    history.append(
      node('h2', 'Документы устройства'),
      node('p', 'Добавьте схему, плату, корпус или прошивку. Исходные файлы сохранятся внутри проекта.'),
    )
    return
  }
  const { history: versions, tips } = docInfo
  const latest = versions.at(-1)
  history.append(node('h2', latest.name))
  if (tips.size === 1) history.append(button('Добавить редакцию…', () => pickRevision(selected)))
  else
    history.append(
      node(
        'p',
        'В копиях изменён один документ. Скачайте обе версии для сравнения. Выбор основной создаст новую редакцию и сохранит обе исходные.',
      ),
    )
  for (let i = versions.length - 1; i >= 0; i--) {
    const v = versions[i]
    const section = document.createElement('section')
    section.append(node('b', '№' + (i + 1) + ' · ' + v.name))
    if (tips.has(v.id))
      section.append(node('small', tips.size > 1 ? 'Параллельная версия' : 'Текущая редакция'))
    section.append(
      node('small', v.author + ' · ' + new Date(v.time).toLocaleString('ru-RU') + ' · ' + v.format),
    )
    for (const id of v.sources) {
      const source = project.revisions.find((r) => r.id === id)
      const tips = docs.get(source.document).tips
      const detail = node('small', 'Источник — ' + labels.get(id))
      if (tips.size !== 1 || !tips.has(id)) {
        detail.className = 'conflict'
        detail.append(' · проверьте изменения')
      }
      section.append(detail)
    }
    section.append(button('Скачать файл', () => download(v.name, new Blob([contents(v)]))))
    if (tips.size > 1 || i !== versions.length - 1)
      section.append(
        button(tips.size > 1 ? 'Выбрать основной' : 'Восстановить', () =>
          run(async () => {
            const author = authorName()
            if (
              confirm(
                'Создать новую редакцию на основе №' + (i + 1) + '? Прежние версии останутся в истории.',
              )
            )
              show(await restore(project, v.id, author), true, selected)
          }),
        ),
      )
    history.append(section)
  }
}
function authorName() {
  if (!el('author').value.trim()) throw Error('Введите имя автора')
  return el('author').value
}
function pickRevision(id) {
  if (!el('author').value.trim()) {
    el('author').reportValidity()
    el('author').focus()
    return
  }
  const source = el('source').value
  if (id && source && project.revisions.some((r) => r.id === source && r.document === id)) {
    status('В качестве источника выберите другой документ.', true)
    return
  }
  choose(
    types,
    async (files) => {
      let next = project
      for (const input of files) next = await append(next, input, authorName(), id, source ? [source] : [])
      show(next, true, next.revisions.at(-1).document)
    },
    !id,
  )
}
el('add').onclick = () => pickRevision()
const discard = () => !dirty || confirm('Закрыть проект без сохранения изменений?')
el('new').onclick = () => {
  if (!discard()) return
  project = null
  binding = null
  syncControls()
  dirty = false
  el('project').hidden = el('save').hidden = el('merge').hidden = true
  el('create').hidden = false
  el('name').value = ''
  el('name').focus()
  document.title = 'Полдень · Проект устройства'
  status('Создайте устройство или откройте файл .polden.')
}
el('create').onsubmit = (event) => {
  event.preventDefault()
  run(() => show(createDevice(el('name').value), true))
}
el('open').onclick = () =>
  choose('.polden', async ([input]) => {
    const next = await readDevice(input)
    if (discard()) {
      binding = null
      show(next, false)
    }
  })
el('merge').onclick = () =>
  choose('.polden', async ([input]) => {
    const next = merge(project, await readDevice(input))
    if (project.revisions.length === next.revisions.length)
      return status('Все редакции копии уже есть в проекте.')
    show(next, true, selected)
  })
el('save').onclick = () => {
  download(
    project.title.replace(/[\\/:*?"<>|]/g, '_') + '.polden',
    new Blob([JSON.stringify(project)], { type: 'application/json' }),
  )
  dirty = false
  status('Загрузка запрошена. Перед закрытием проверьте сохранённый файл.')
}
addEventListener('beforeunload', (event) => {
  if (dirty) {
    event.preventDefault()
    event.returnValue = true
  }
})

// Only a server read or a confirmed write establishes the base for the next save.
// Selecting a project in the list never changes the open project's identity.
const settings = document.querySelector('script[data-devices]')?.dataset
let account, binding
const list = el('devices')
function syncControls() {
  const locked = binding && settings.userId && settings.userId !== binding.owner
  el('sync').hidden = !project || !!locked
  el('server-merge').hidden = !project || ![...list.options].some((o) => o.value === project.id)
  el('generation').textContent = binding ? 'Открытая версия №' + binding.generation : 'Локальная копия'
  if (locked) {
    el('project').hidden = el('save').hidden = el('merge').hidden = true
    document.title = 'Полдень · Проект устройства'
    status('Сеанс изменился. Для доступа к открытой копии войдите в прежнюю учётную запись.', true)
  } else if (binding && el('project').hidden && account === binding.owner) {
    el('project').hidden = el('save').hidden = el('merge').hidden = false
    document.title = project.title + ' · Полдень'
    status('Доступ к открытой копии восстановлен.')
  }
}
function checkAccount(user) {
  if (!user || account !== user) throw Error('Сеанс изменился. Проверьте учётную запись.')
}
async function request(user, path = '', body) {
  checkAccount(user)
  const headers = { 'X-Polden-Account': user }
  if (body) headers['Content-Type'] = 'application/json'
  const response = await fetch(settings.account + '/api/v1/workspace/devices' + path, {
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    headers,
    method: body ? 'PUT' : 'GET',
    body,
    signal: AbortSignal.timeout(90000),
  }).catch(() => {
    throw Error('Сервер недоступен. Скачайте проект и повторите попытку позже.')
  })
  checkAccount(user)
  if (response.status === 409) {
    el('server-merge').hidden = false
    throw Error('На сервере другая версия. Объедините копии, проверьте редакции и снова сохраните проект.')
  }
  if (!response.ok)
    throw Error(
      response.status === 413
        ? 'Архив превышает лимит сервера.'
        : 'Ошибка сервера ' + response.status + '. Проверьте доступ и сохраните локальную копию.',
    )
  return response
}
let refreshId = 0
async function refresh() {
  const serial = ++refreshId
  const user = account
  try {
    const devices = await (await request(user)).json()
    if (serial !== refreshId || user !== account) return
    const previous = list.value
    list.replaceChildren(...devices.map((d) => new Option(d.title + ' · №' + d.generation, d.id)))
    if (devices.some((d) => d.id === previous)) list.value = previous
    if (!devices.length) list.add(new Option('Пока нет проектов', ''))
    el('server-open').disabled = !devices.length
    syncControls()
  } catch (e) {
    if (serial === refreshId && user === account) status(e.message, true)
  }
}
function sessionChanged() {
  const id = settings.userId
  account = id === 'guest' ? '' : id
  el('storage').hidden = !account
  list.replaceChildren()
  el('server-open').disabled = true
  syncControls()
  if (account) refresh()
}
async function openServer(combine) {
  const user = account
  const id = combine ? project.id : list.value
  const response = await request(user, '/' + id)
  const generation = Number(response.headers.get('X-Polden-Generation'))
  const copy = await readDevice(await response.blob())
  checkAccount(user)
  if (copy.id !== id || !Number.isSafeInteger(generation) || generation < 1)
    throw Error('Некорректная версия проекта на сервере.')
  if (!combine && !discard()) return
  const next = combine ? merge(project, copy) : copy
  binding = { owner: user, generation }
  show(next, combine, combine ? selected : undefined)
}
el('refresh').onclick = refresh
el('server-open').onclick = () => run(() => openServer(false))
el('server-merge').onclick = () => run(() => openServer(true))
el('server-save').onclick = () =>
  run(async () => {
    const user = account
    if (binding) checkAccount(binding.owner)
    const response = await request(
      user,
      '/' + project.id + '?base=' + (binding?.generation ?? 0),
      JSON.stringify(project),
    )
    const saved = await response.json()
    checkAccount(user)
    if (saved.id !== project.id || !Number.isSafeInteger(saved.generation) || saved.generation < 1)
      throw Error('Сервер не подтвердил версию проекта.')
    binding = { owner: user, generation: saved.generation }
    dirty = false
    syncControls()
    status('Проект сохранён на сервере. Версия №' + saved.generation + '.')
    await refresh()
    if (user === account) list.value = saved.id
  })
if (settings?.devices.split(' ').includes(location.origin)) {
  addEventListener('polden-account', sessionChanged)
  sessionChanged()
}
