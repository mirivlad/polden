import { digest, encode, type Resource } from './resources'

// Flash is erased to FF. Addresses in Intel HEX are byte addresses, including holes.
export function intelHex(text: string) {
  const flash = new Uint8Array(32768).fill(255)
  const used = new Set<number>()
  let base = 0,
    end = 0,
    eof = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (eof || !/^:(?:[\da-f]{2}){5,260}$/i.test(line)) throw Error('Неверная запись Intel HEX')
    const bytes = line
      .slice(1)
      .match(/../g)!
      .map((x) => parseInt(x, 16))
    const [length, hi, lo, type] = bytes
    if (length !== bytes.length - 5 || bytes.reduce((a, b) => a + b, 0) % 256)
      throw Error('Неверная длина или контрольная сумма HEX')
    const addr = hi * 256 + lo
    if (type === 0) {
      const offset = base + addr
      if (offset + length > flash.length) throw Error('За пределами Flash ATmega328P (32 КиБ)')
      for (let i = 0; i < length; i++) {
        if (used.has(offset + i)) throw Error('Повтор адреса HEX')
        used.add(offset + i)
        flash[offset + i] = bytes[4 + i]
      }
      end = Math.max(end, offset + length)
    } else if (addr !== 0) throw Error('Неверный адрес служебной записи HEX')
    else if (type === 1 && !length) eof = true
    else if ((type === 2 || type === 4) && length === 2)
      base = (bytes[4] * 256 + bytes[5]) * (type === 2 ? 16 : 65536)
    else if (!([3, 5].includes(type) && length === 4)) throw Error('Неподдерживаемая запись HEX')
  }
  if (!eof || !used.has(0) || !used.has(1)) throw Error('Нет вектора сброса или конца HEX')
  return flash.slice(0, end)
}

export async function firmware(file: File): Promise<Resource> {
  if (file.size > 1024 * 1024) throw Error('HEX больше 1 МиБ')
  const bytes = intelHex(await file.text())
  const sha256 = await digest(bytes)
  return {
    id: 'fw' + sha256.slice(0, 32),
    type: 'image',
    name: file.name.replace(/\.i?hex$/i, '').slice(0, 116) + '.bin',
    source: 'Intel HEX · ATmega328P',
    license: 'Не указана',
    version: '1',
    size: bytes.length,
    data: encode(bytes),
    sha256,
  }
}

export async function binaryROM(file: File, capacity = 65536, source = 'ПЗУ · Z80'): Promise<Resource> {
  if (!/\.(bin|rom)$/i.test(file.name) || !file.size || file.size > capacity)
    throw Error(
      'Выберите двоичное ПЗУ .bin или .rom размером от 1 до ' +
        (capacity === 65536 ? '65 536' : capacity) +
        ' байт',
    )
  const bytes = new Uint8Array(await file.arrayBuffer())
  const sha256 = await digest(bytes)
  return {
    id: 'rom' + sha256.slice(0, 32),
    type: 'image',
    name: file.name.slice(0, -4).slice(0, 116) + '.bin',
    source,
    license: 'Не указана',
    version: '1',
    size: bytes.length,
    data: encode(bytes),
    sha256,
  }
}
