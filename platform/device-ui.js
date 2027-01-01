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
const editor = el('editor')
const frame = editor.querySelector('iframe')
const feedback = el('feedback')
const cad =
  editor.dataset.home && new URL(editor.dataset.home).origin === location.origin ? editor.dataset.cad : null
const extension = ({ name }) => name.split('.').pop().toLowerCase()
const encode = (data) => new TextEncoder().encode(JSON.stringify(data))
const decode = (r) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(contents(r)))
const revisionById = (id) => project.revisions.find((r) => r.id === id)
async function saveDocument(device, name, text, author, base, sources) {
  let next = device
  if (extension({ name }) === 'psim') {
    const { open } = await import('../project.js')
    const scheme = await open(new TextEncoder().encode(text).buffer)
    const used = new Set(scheme.components.map((part) => part.firmware))
    sources = sources.filter((id) => !['bin', 'rom'].includes(revisionById(id).format))
    for (const image of scheme.resources.filter((r) => r.type === 'image' && used.has(r.id))) {
      let resource = next.revisions.find(
        (r) => r.sha256 === image.sha256 && ['bin', 'rom'].includes(r.format),
      )
      if (!resource) {
        next = await append(next, new File([contents(image)], image.name), author)
        resource = next.revisions.at(-1)
      }
      if (!sources.includes(resource.id)) sources.push(resource.id)
    }
  }
  return append(next, new File([text], name), author, base?.document, sources)
}

function availableName(name) {
  const names = new Set(project.revisions.map((r) => r.name))
  if (!names.has(name)) return name
  const [stem, ext] = name.split('.')
  let number = 2
  while (names.has(stem + ' ' + number + '.' + ext)) number++
  return stem + ' ' + number + '.' + ext
}

function editDocument(name, bytes, base, sources = base?.sources ?? []) {
  const author = authorName()
  if (el('project').hidden) throw Error('Проверьте учётную запись')
  if (!base) name = availableName(name)
  const original = project
  const type = extension({ name })
  const apps = {
    psim: (cad && editor.dataset.sim) || '/index.html',
    ppcb: (cad && editor.dataset.pcb) || '/pcb.html',
    fshape: cad,
  }
  const target = new URL(apps[type], location.href)
  target.hash = 'device'
  let channel, saveTimeout
  const timeout = setTimeout(
    () => {
      feedback.textContent = 'Редактор не ответил. Проверьте адрес и версию комплекта.'
    },
    type === 'fshape' ? 180000 : 15000,
  )
  function checkSession() {
    if (original !== project || el('project').hidden || !editor.open)
      throw Error('Проект или сеанс изменился. Проверьте учётную запись.')
  }
  function ready(event) {
    if (
      event.source !== frame.contentWindow ||
      event.origin !== target.origin ||
      event.data !== 'polden.device.ready'
    )
      return
    removeEventListener('message', ready)
    if (el('project').hidden) return
    const pair = new MessageChannel()
    channel = pair.port1
    channel.onmessage = async ({ data }) => {
      clearTimeout(timeout)
      clearTimeout(saveTimeout)
      try {
        checkSession()
        if (data.error) throw Error(data.error)
        if (data.ready) {
          feedback.textContent = 'Изменения пока только в редакторе'
          el('apply').disabled = false
          return
        }
        if (typeof data.text !== 'string' || !el('cancel').disabled) return
        const next = await saveDocument(original, name, data.text, author, base, sources)
        checkSession()
        const saved = next.revisions.at(-1)
        if (
          !base ||
          saved.sha256 !== base.sha256 ||
          JSON.stringify(saved.sources) !== JSON.stringify(base.sources)
        )
          show(next, true, saved.document)
        else status('Изменений нет. Редакция сохранена ранее.')
        close()
      } catch (e) {
        feedback.textContent = e.message
        if (el('cancel').disabled) el('apply').disabled = false
        el('cancel').disabled = false
        frame.inert = false
      }
    }
    frame.contentWindow.postMessage({ type: 'polden.device.open', bytes }, target.origin, [pair.port2])
  }
  function close() {
    el('apply').onclick = el('cancel').onclick = editor.oncancel = null
    clearTimeout(timeout)
    clearTimeout(saveTimeout)
    removeEventListener('message', ready)
    channel?.close()
    editor.close()
    frame.removeAttribute('src')
  }
  el('editing').textContent =
    project.title +
    ' · ' +
    name +
    (base ? ' · №' + documents(project).get(base.document).history.length : ' · новый документ')
  feedback.textContent = 'Загрузка редактора…'
  el('cancel').disabled = frame.inert = false
  el('apply').disabled = true
  el('apply').onclick = () => {
    if (el('project').hidden) return
    el('apply').disabled = el('cancel').disabled = frame.inert = true
    feedback.textContent = 'Проверка документа…'
    saveTimeout = setTimeout(() => {
      feedback.textContent = 'Нет ответа редактора. Проверьте документ перед выходом.'
      el('cancel').disabled = frame.inert = false
    }, 90000)
    channel.postMessage('save')
  }
  el('cancel').onclick = () => {
    if (el('apply').disabled || confirm('Выйти без сохранения изменений в устройство?')) close()
  }
  editor.oncancel = (e) => {
    e.preventDefault()
    el('cancel').click()
  }
  addEventListener('message', ready)
  editor.showModal()
  frame.src = target.href
}

el('scheme').onclick = () => run(() => editDocument('Схема.psim'))

async function boardFrom(revision) {
  const { open } = await import('../project.js')
  const { transfer } = await import('../pcb-transfer.js')
  return transfer(await open(contents(revision).buffer))
}

function linkedActions(history, current, docs) {
  const type = extension(current)
  const tool = { psim: 'СИМ', ppcb: 'ПП', fshape: cad && 'САПР' }[type]
  const action = (label, fn) => history.append(button(label, () => run(fn)))
  if (tool) action('Открыть в ' + tool, () => editDocument(current.name, contents(current), current))
  if (type !== 'psim' && type !== 'ppcb') return
  const child = type === 'psim' ? 'ppcb' : 'fshape'
  const linked = [...docs.values()].filter((doc) =>
    doc.history.some(
      (r) =>
        doc.tips.has(r.id) &&
        extension(r) === child &&
        r.sources.some((id) => revisionById(id).document === current.document),
    ),
  )
  if (!linked.length && type === 'psim')
    action('Создать плату', async () => {
      const board = await boardFrom(current)
      if (!board.parts.length) throw Error('На схеме нет позиций для платы')
      editDocument('Плата.ppcb', encode(board), null, [current.id])
    })
  if (!linked.length && type === 'ppcb' && cad)
    action('Создать модель в САПР', async () => {
      const { housingModel } = await import('../mechanical.js')
      editDocument('Плата.fshape', encode(housingModel(decode(current))), null, [current.id])
    })
  for (const doc of linked) {
    const target = doc.history.at(-1)
    history.append(button('Перейти к ' + target.name, () => show(project, dirty, target.document)))
    if (doc.tips.size !== 1 || target.sources.includes(current.id)) continue
    if (type === 'ppcb') {
      history.append(node('p', 'Модель ' + target.name + ' построена по прежней плате. Проверьте корпус.'))
      continue
    }
    action('Сравнить с ' + target.name, async () => {
      const { compareBoard } = await import('../pcb-transfer.js')
      const result = compareBoard(decode(target), await boardFrom(current))
      if (target.sources.filter((id) => revisionById(id).document === current.document).length !== 1)
        throw Error('У платы несколько исходных редакций. Уточните привязку перед обновлением.')
      const sources = target.sources.map((id) =>
        revisionById(id).document === current.document ? current.id : id,
      )
      const preview = node('section', '')
      preview.id = 'differences'
      preview.append(node('b', 'Обновление ' + target.name + ' · изменений ' + result.changes.length))
      if (!result.changes.length)
        preview.append(node('p', 'Соединения и позиции совпадают. Изменится привязка к схеме.'))
      for (const change of result.changes) preview.append(node('small', change))
      for (const conflict of result.conflicts) preview.append(node('p', conflict))
      preview.append(
        button(result.conflicts.length ? 'Снять конфликтующие дорожки и проверить' : 'Проверить в ПП', () =>
          run(() => editDocument(target.name, encode(result.board), target, sources)),
        ),
        button('Отмена', () => preview.remove()),
      )
      el('differences')?.remove()
      history.prepend(preview)
    })
  }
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
  if (tips.size === 1) {
    if (!el('scheme').hidden) linkedActions(history, latest, docs)
    history.append(button('Добавить редакцию…', () => pickRevision(selected)))
  } else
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
        detail.append(
          extension(v) === 'fshape' && extension(source) === 'ppcb'
            ? ' · плата изменилась, проверьте корпус'
            : ' · проверьте изменения',
        )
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
  if (!el('author').value.trim()) {
    el('author').focus()
    throw Error('Введите имя автора')
  }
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
  if (dirty || editor.open) {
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
  editor.classList.toggle('locked', !!binding && el('project').hidden)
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

el('prepare-offline').onclick = () =>
  run(async () => {
    const { installOffline } = await import('../install.js')
    const registration = await installOffline()
    el('status').textContent = registration.waiting
      ? 'Обновление готово. Закройте вкладки платформы.'
      : 'Проекты доступны офлайн. Для редактирования подготовьте офлайн-копии СИМ и ПП на их адресах.'
  })
