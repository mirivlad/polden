// FD1793 family, positive data bus, 1 MHz mini-drive timing. The media
// boundary is a sector image: it contains no gaps, flux transitions or bad CRCs.
export const trdSize = 80 * 2 * 16 * 256
export type Medium = { bytes: Uint8Array; protected: boolean; onWrite?: (offset: number) => void }
export type Drive = { unit: number; side: number; ready: boolean; double: boolean }
export function diskController(media: (Medium | undefined)[]) {
  if (media.some((m) => m && m.bytes.length !== trdSize)) throw Error('Нужен образ TRD 640 КиБ')
  const cylinders = [0, 0, 0, 0]
  let command = 0,
    track = 0,
    sector = 1,
    data = 0,
    status = 0,
    direction = 1
  let active = -1,
    side = 0,
    head = 0,
    seek = 0,
    due = Infinity
  let drq = false,
    irq = false,
    busy = false,
    written = 0,
    read = 0
  let index = 0,
    offset = 0
  let error = ''
  const block = new Uint8Array(256)
  function finish(reason = 0) {
    status |= reason
    busy = drq = false
    irq = true
    due = Infinity
  }
  function load(now: number, drive: Drive) {
    const medium = media[active]
    if (!medium || !drive.ready) return finish(128)
    if (!drive.double) {
      error = 'Образ TRD требует двойной плотности'
      return finish(16)
    }
    if (
      track !== cylinders[active] ||
      sector < 1 ||
      sector > 16 ||
      (command & 2 && side !== ((command >> 3) & 1))
    )
      return finish(16)
    if (command & 32 && medium.protected) return finish(64)
    index = 0
    offset = ((track * 2 + side) * 16 + sector - 1) * 256
    if (!(command & 32)) block.set(medium.bytes.subarray(offset, offset + 256))
    due = now + 32
  }
  // The host may run a whole worker block without polling. Service all elapsed
  // byte deadlines, including missed DRQs. Never modify a source file.
  function sync(now: number, drive: Drive) {
    if (!busy) return
    if (active !== drive.unit || side !== drive.side || !drive.ready || !media[active]) return finish(128)
    if (command < 128) {
      if (now < due) return
      cylinders[active] = head
      track = seek
      return finish(command & 4 && track !== head ? 16 : 0)
    }
    while (now >= due) {
      if (drq) {
        status |= 4
        if (command & 32) {
          if (index === 0) return finish()
          block[index] = 0
        }
        index++
      }
      if (index === 256) {
        drq = false
        if (command & 32) {
          if (media[active]!.protected) return finish(64)
          media[active]!.bytes.set(block, offset)
          media[active]!.onWrite?.(offset)
          written++
        } else read++
        if (!(command & 16)) return finish()
        sector++
        load(due, drive)
        continue
      }
      if (!(command & 32)) data = block[index]
      drq = true
      due += 32
    }
  }
  function start(value: number, now: number, drive: Drive) {
    if ((value & 240) === 208) {
      finish()
      irq = !!(value & 8)
      if (value & 7) error = 'Условное прерывание по индексу или готовности вне модели'
      return
    }
    if (busy) return
    command = value
    active = drive.unit
    side = drive.side
    error = ''
    irq = drq = false
    status = 0
    busy = true
    if (!drive.ready || !media[active]) return finish(128)
    if (command < 128) {
      const position = cylinders[active]
      if (command < 32) {
        seek = command < 16 ? 0 : data
        direction = seek >= position ? 1 : -1
        head = Math.min(79, seek)
      } else {
        if (command & 64) direction = command & 32 ? -1 : 1
        head = Math.min(79, Math.max(0, position + direction))
        seek = command & 16 ? (track + direction) & 255 : track
        if (!head && direction < 0) seek = 0
      }
      due = now + Math.max(1, Math.abs(position - head)) * [6000, 12000, 20000, 30000][command & 3]
    } else if (command < 192) load(now + (command & 4 ? 15000 : 0), drive)
    else {
      error = 'Команда дорожки или адресного поля вне секторной модели'
      finish(16)
    }
  }
  function flags(drive: Drive) {
    const medium = media[drive.unit]
    let v = status | Number(busy)
    if (!drive.ready || !medium) v |= 128
    if (command < 128) {
      if (medium?.protected) v |= 64
      if (medium && cylinders[drive.unit] === 0) v |= 4
    } else if (drq) v |= 2
    return v
  }
  function access(reg: number, value: number | undefined, now: number, drive: Drive) {
    sync(now, drive)
    if (value === undefined) {
      if (reg === 0) {
        irq = false
        return flags(drive)
      }
      if (reg === 1) return track
      if (reg === 2) return sector
      if (drq && !(command & 32)) {
        drq = false
        index++
      }
      return data
    }
    if (reg === 0) start(value, now, drive)
    else if (reg === 1 && !busy) track = value
    else if (reg === 2 && !busy) sector = value
    else if (reg === 3) {
      data = value
      if (drq && command & 32) {
        block[index++] = value
        drq = false
      }
    }
  }
  return {
    access,
    sync,
    reset() {
      busy = irq = drq = false
      due = Infinity
      track = command = data = status = 0
      sector = 1
      error = ''
    },
    get drq() {
      return drq
    },
    get irq() {
      return irq
    },
    state(drive: Drive) {
      return {
        track,
        sector,
        side: drive.side,
        unit: drive.unit,
        status: flags(drive),
        command,
        drq,
        irq,
        busy,
        written,
        read,
        error,
      }
    },
  }
}
