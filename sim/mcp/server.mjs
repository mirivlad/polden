import { open as openFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { chromium } from 'playwright'
import { z } from 'zod'
import { maxBytes, open, withVariant, serialize } from '../dist/project.js'

const [source, grant, name, flag, target, ...extra] = process.argv.slice(2)
if (
  !source?.endsWith('.psim') ||
  (grant !== undefined &&
    (grant !== '--allow-variant' || !name || flag !== '--copy' || !target?.endsWith('.psim') || extra.length))
) {
  throw Error('node mcp/server.mjs file.psim [--allow-variant NAME --copy new.psim]')
}
// Snapshot once. The client cannot choose a path, refresh a changed source or replace a file.
const file = await openFile(source, 'r')
const bytes = await (async () => {
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > maxBytes) throw Error('Нужен файл до 2 МиБ')
    const buf = Buffer.alloc(stat.size)
    await file.read(buf)
    return buf
  } finally {
    await file.close()
  }
})()
const project = await open(bytes.buffer)
const selected = (project.variants ?? []).filter((v) => v.name === name)
if (grant && selected.length !== 1) throw Error('Укажите один существующий вариант')
const server = new McpServer({ name: 'polden-sim', version: '1.0.0' })
const browser = await chromium.launch()
const context = await browser.newContext({ serviceWorkers: 'block', offline: true })
const page = await context.newPage()
const origin = 'https://polden.invalid/'
await context.route('**/*', (route) => {
  const url = route.request().url()
  if (url === origin) return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
  const file = url.slice(origin.length)
  if (!url.startsWith(origin) || !/^[a-zA-Z0-9-]+\.(js|wasm)$/.test(file)) return route.abort()
  return route.fulfill({ path: fileURLToPath(new URL('../dist/' + file, import.meta.url)) })
})
await page.goto(origin)
await page.evaluate(async (base64) => {
  window.api = await import('/api-v1.js')
  window.bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer
}, bytes.toString('base64'))

let busy = false
let remaining = 128
let runs = 16
const reply = (text, isError = false) => ({ content: [{ type: 'text', text }], isError })
function tool(id, description, schema, call, readOnlyHint = true) {
  server.registerTool(
    id,
    {
      description,
      inputSchema: z.strictObject(schema),
      annotations: { readOnlyHint, openWorldHint: false, destructiveHint: false },
    },
    async (args, { signal }) => {
      if (busy) return reply('Дождитесь предыдущей операции', true)
      if (remaining-- <= 0) return reply('Лимит сеанса исчерпан', true)
      busy = true
      try {
        signal.throwIfAborted()
        const text = JSON.stringify(await call(args, signal))
        return Buffer.byteLength(text) <= 65536
          ? reply(text)
          : reply('Слишком много данных, уменьшите выборку', true)
      } catch (e) {
        // Avoid exposing paths, traces or the contents of an invalid project.
        return reply(
          e.code === 'EEXIST' ? 'Копия уже существует' : 'Операция прервана или недоступна для проекта',
          true,
        )
      } finally {
        busy = false
      }
    },
  )
}
tool('check', 'Проверить выбранный проект СИМ и электрические связи', {}, () =>
  page.evaluate(() => api.check(bytes)),
)
const blocks = z.int().min(1).max(64)
for (const method of ['run', 'replay']) {
  const action = z.strictObject({ block: blocks, id: z.string().min(1).max(64), value: z.number().finite() })
  tool(
    method,
    method === 'run'
      ? 'Запустить расчёт. Для ngspice оставьте параметры пустыми'
      : 'Повторить журнал ngspice из проекта или задать blocks и действия контроллера',
    {
      blocks: blocks.optional(),
      ...(method === 'replay' ? { actions: z.array(action).max(64).optional() } : {}),
    },
    async (args, signal) => {
      if (runs-- <= 0) throw Error('Лимит расчётов')
      const cancel = () => page.evaluate(() => window.control?.abort()).catch(() => {})
      signal.addEventListener('abort', cancel, { once: true })
      try {
        return await page.evaluate(
          async ({ method, args }) => {
            window.result = undefined
            window.control = new AbortController()
            const request = Object.keys(args).length ? args : undefined
            const next = await api[method](bytes, request, control.signal)
            window.result = next
            return { version: next.version, engine: next.engine, count: next.count }
          },
          { method, args },
        )
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    },
  )
}
tool(
  'read',
  'Прочитать измерения последнего успешного расчёта по смещению с нуля',
  { offset: z.int().min(0).max(120000), limit: z.int().min(1).max(64) },
  (args) => page.evaluate(({ offset, limit }) => result.read(offset, limit), args),
)
if (grant) {
  let saved = false
  tool(
    'save_variant',
    'Создать новую копию с единственным вариантом, разрешённым при запуске',
    {},
    async () => {
      if (saved) throw Error('Копия уже создана')
      const text = serialize(withVariant(project, selected[0]))
      await writeFile(target, text, { flag: 'wx', mode: 0o600 })
      saved = true
      return { saved: true, variant: name }
    },
    false,
  )
}
server.server.onclose = () => browser.close()
process.stdin.once('end', () => server.close())
await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 65536 }))
