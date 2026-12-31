// Append-only device archive. Document bytes belong to their native editor.
export const maxBytes = 160 * 1024 * 1024
const format = 'polden.device/1'
const uuid = () => crypto.randomUUID()
const isId = (value) => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
const label = (value) =>
  typeof value === 'string' && value.trim() && value.length <= 240 && !/[\x00-\x1f]/.test(value)
const ext = (name) => name.split('.').pop().toLowerCase()

export function createDevice(title) {
  if (!label(title)) throw Error('Укажите название устройства')
  return { format, id: uuid(), title: title.trim(), revisions: [] }
}

function encode(bytes) {
  let result = ''
  // Each chunk except the last must contain a whole number of base64 triples.
  for (let i = 0; i < bytes.length; i += 24576)
    result += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)))
  return result
}
export function contents(revision) {
  const raw = atob(revision.data)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}
async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}
function describe(name, bytes) {
  if (!label(name) || /[\\/:*?"<>|]/.test(name) || !bytes.length)
    throw Error('Недопустимое имя или пустой файл')
  const type = ext(name)
  if (['bin', 'rom', 'hex', 'elf'].includes(type)) return type
  if (!['psim', 'ppcb', 'fshape'].includes(type)) throw Error('Нужны схема, плата, модель САПР или прошивка')
  const obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (
    type === 'psim' &&
    Number.isSafeInteger(obj?.schemaVersion) &&
    obj.schemaVersion > 0 &&
    Array.isArray(obj.components) &&
    Array.isArray(obj.wires)
  )
    return 'psim/' + obj.schemaVersion
  if (type === 'ppcb' && /^polden\.pcb\/[1-9]\d*$/.test(obj?.format) && Array.isArray(obj.parts))
    return obj.format
  if (
    type === 'fshape' &&
    obj?.format === 'freeshape' &&
    Array.isArray(obj.features) &&
    Number.isSafeInteger(obj.version ?? 1)
  )
    return 'fshape/' + (obj.version ?? 1)
  throw Error('Содержимое не соответствует расширению файла')
}

// Every parent and source precedes its consumer. A fork has several tips until resolved.
export function documents(device) {
  const docs = new Map()
  for (const entry of device.revisions) {
    if (!docs.has(entry.document)) docs.set(entry.document, { history: [], tips: new Set() })
    const doc = docs.get(entry.document)
    doc.history.push(entry)
    for (const parent of entry.parents) doc.tips.delete(parent)
    doc.tips.add(entry.id)
  }
  return docs
}
function checkLinks(entry, known, roots) {
  if (
    !isId(entry.id) ||
    known.has(entry.id) ||
    !isId(entry.document) ||
    !label(entry.author) ||
    !Number.isSafeInteger(entry.time) ||
    entry.time < 0 ||
    entry.time > 8640000000000000
  )
    throw Error('Повреждены сведения о редакции')
  for (const refs of [entry.parents, entry.sources]) {
    if (
      !Array.isArray(refs) ||
      refs.length > 1024 ||
      new Set(refs).size !== refs.length ||
      refs.some((id) => !known.has(id))
    )
      throw Error('Не найдена исходная редакция или ссылка повторяется')
  }
  const existing = roots.has(entry.document)
  if (
    (existing ? !entry.parents.length : entry.parents.length) ||
    entry.parents.some(
      (id) => known.get(id).document !== entry.document || ext(known.get(id).name) !== ext(entry.name),
    ) ||
    entry.sources.some((id) => known.get(id).document === entry.document)
  )
    throw Error('Нарушена история документа')
  roots.add(entry.document)
  known.set(entry.id, entry)
}
function checkSize(device) {
  if (device.revisions.length > 1024 || new Blob([JSON.stringify(device)]).size > maxBytes)
    throw Error('В проекте допустимо до 1024 редакций и 160 МиБ')
  return device
}

export async function readDevice(file) {
  if (file.size > maxBytes) throw Error('Размер проекта превышает 160 МиБ')
  const device = JSON.parse(await file.text())
  if (
    device?.format !== format ||
    !isId(device.id) ||
    !label(device.title) ||
    !Array.isArray(device.revisions)
  )
    throw Error('Неизвестный формат устройства')
  checkSize(device)
  const known = new Map(),
    roots = new Set()
  for (const entry of device.revisions) {
    if (!label(entry?.name) || typeof entry.data !== 'string') throw Error('Нет данных документа')
    checkLinks(entry, known, roots)
    const bytes = contents(entry)
    if (entry.sha256 !== (await digest(bytes)) || entry.format !== describe(entry.name, bytes))
      throw Error('Повреждён документ ' + entry.name)
  }
  return device
}

export async function append(device, file, author, document = uuid(), sources = []) {
  if (file.size > maxBytes) throw Error('Слишком большой файл')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const doc = documents(device).get(document)
  const revision = {
    id: uuid(),
    document,
    parents: doc ? [...doc.tips] : [],
    sources: [...sources],
    author: author.trim(),
    time: Date.now(),
    name: file.name,
    format: describe(file.name, bytes),
    sha256: await digest(bytes),
    data: encode(bytes),
  }
  checkLinks(
    revision,
    new Map(device.revisions.map((r) => [r.id, r])),
    new Set(device.revisions.map((r) => r.document)),
  )
  return checkSize({ ...device, revisions: [...device.revisions, revision] })
}

export function restore(device, id, author) {
  const revision = device.revisions.find((r) => r.id === id)
  if (!revision) throw Error('Нет такой редакции')
  return append(
    device,
    new File([contents(revision)], revision.name),
    author,
    revision.document,
    revision.sources,
  )
}

// Merge only validated copies. Never choose between simultaneous edits by timestamp.
export function merge(device, other) {
  if (device.id !== other.id || device.title !== other.title) throw Error('Копия другого устройства')
  const known = new Map(device.revisions.map((r) => [r.id, r]))
  const roots = new Set(device.revisions.map((r) => r.document))
  for (const entry of other.revisions) {
    const same = known.get(entry.id)
    if (!same) checkLinks(entry, known, roots)
    else if (JSON.stringify(same) !== JSON.stringify(entry)) throw Error('Разное содержимое одной редакции')
  }
  return checkSize({ ...device, revisions: [...known.values()] })
}
