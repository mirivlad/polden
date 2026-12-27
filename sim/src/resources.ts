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
export const model = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('D'), Is: current, N: z.number().positive().max(100) }),
  z.strictObject({ type: z.literal('NPN'), Is: current, Bf: z.number().positive().max(1e6) }),
])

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
    return model.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch {
    throw Error('Проверьте модель «' + r.name + '». Нужны type, Is и N для диода или Bf для NPN.')
  }
}

export async function digest(bytes: Uint8Array<ArrayBuffer>) {
  if (!globalThis.crypto?.subtle) throw Error('Для проверки файлов откройте СИМ по HTTPS или на localhost.')
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}
