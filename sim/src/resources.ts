import { blockLines, subcircuit, validateBlock } from './spice'
import { z } from 'zod'

export const resourceLimit = 1024 * 1024
export const modelLimit = 4096
const metadata = z.string().trim().min(1).max(160)
export const resource = z.strictObject({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/),
  name: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[^/\\:\x00-\x1f\u202a-\u202e\u2066-\u2069]+\.(json|bin)$/i),
  type: z.enum(['model', 'image']),
  version: metadata,
  source: metadata,
  license: metadata,
  size: z.int().positive().max(resourceLimit),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  data: z.string().max(4 * Math.ceil(resourceLimit / 3)),
})
export type Resource = z.infer<typeof resource>

const current = z.number().positive().max(1)
export const primitive = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('D'), Is: current, N: z.number().positive().max(100) }),
  z.strictObject({ type: z.literal('NPN'), Is: current, Bf: z.number().positive().max(1e6) }),
])

export const model = z.union([primitive, subcircuit])

export function encode(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

export function decode(r: Resource) {
  if (
    r.size > (r.type === 'model' ? modelLimit : resourceLimit) ||
    r.data.length !== 4 * Math.ceil(r.size / 3)
  )
    throw Error('Неверный размер файла «' + r.name + '»')
  try {
    const binary = atob(r.data)
    if (binary.length !== r.size || btoa(binary) !== r.data) throw Error()
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    throw Error('Повреждены данные файла «' + r.name + '»')
  }
}

export function readModel(r: Resource) {
  const bytes = decode(r)
  try {
    return parseModel(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch (e) {
    if (e instanceof Error && !(e instanceof z.ZodError || e instanceof SyntaxError)) throw e
    throw Error(
      'Проверьте модель «' +
        r.name +
        '». Для диода нужны Is и N, для NPN — Is и Bf, для SUBCKT — pins и parts.',
    )
  }
}

export async function digest(bytes: Uint8Array<ArrayBuffer>) {
  if (!globalThis.crypto?.subtle) throw Error('Для проверки файлов откройте СИМ по HTTPS или на localhost.')
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}

export type Model = z.infer<typeof model>
export function parseModel(data: unknown): Model {
  const m = model.parse(data)
  if (m.type === 'SUBCKT') validateBlock(m)
  return m
}

export function spiceText(r: Resource) {
  const m = readModel(r)
  const name = 'P_' + r.sha256.slice(0, 12)
  if (m.type === 'SUBCKT') return blockLines(m, name).join('\n') + '\n'
  const param = m.type === 'D' ? 'N=' + m.N : 'Bf=' + m.Bf
  return '.model ' + name + ' ' + m.type + '(Is=' + m.Is + ' ' + param + ')\n'
}

export async function makeModel(
  name: string,
  version: string,
  source: string,
  license: string,
  data: unknown,
) {
  const bytes = new TextEncoder().encode(JSON.stringify(parseModel(data)))
  if (bytes.length > modelLimit) throw Error('Модель больше 4 КиБ.')
  const sha256 = await digest(bytes)
  return resource.parse({
    id: 'r' + sha256.slice(0, 32),
    type: 'model',
    name: name + '.json',
    version,
    source,
    license,
    size: bytes.length,
    sha256,
    data: encode(bytes),
  })
}
