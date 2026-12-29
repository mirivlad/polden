import { trdSize, type Medium } from '../../components/fdc'
import { hex, type RetroFrame } from './z80'

type Disk = Medium & { name: string; dirty: boolean }
type Patch = { unit: number; offset: number; bytes: Uint8Array }
export function diskSession(download: (bytes: BlobPart, name: string) => void) {
  const media: (Disk | undefined)[] = []
  let slot = 0
  function discard() {
    if (media.some((m) => m?.dirty) && !confirm('Закрыть проект без скачивания изменённых дискет?'))
      return false
    media.length = slot = 0
    return true
  }
  window.addEventListener('beforeunload', (event) => {
    if (media.some((m) => m?.dirty)) {
      event.preventDefault()
      event.returnValue = true
    }
  })
  function controls(reset: () => void) {
    const box = document.createElement('div')
    box.className = 'drive'
    box.innerHTML = `<label>Привод <select aria-label="Привод"><option>A</option><option>B</option><option>C</option><option>D</option></select></label>
      <strong></strong><input type="file" hidden accept=".trd"><button>Открыть TRD · 640 КиБ</button>
      <button>Тестовая дискета</button>
      <label><input type="checkbox"> Разрешить запись в копию</label>
      <button>Скачать копию TRD</button><button>Извлечь</button>
      <output></output><small>Смена дискеты или защиты перезапускает процессор. Образы хранятся отдельно от проекта до его закрытия.</small>`
    document.querySelector('#inputs section')!.prepend(box)
    const choice = box.querySelector('select')!
    const name = box.querySelector('strong')!
    const [file, write] = box.querySelectorAll('input')
    const [open, test, save, eject] = box.querySelectorAll('button')
    const output = box.querySelector('output')!
    function show() {
      const disk = media[slot]
      choice.selectedIndex = slot
      name.textContent = disk ? disk.name + (disk.dirty ? ' · изменён' : '') : 'Нет дискеты'
      write.checked = !!disk && !disk.protected
      write.disabled = save.disabled = eject.disabled = !disk
    }
    choice.onchange = () => {
      slot = choice.selectedIndex
      show()
    }
    function insert(disk?: Disk) {
      if (media[slot]?.dirty && !confirm('Извлечь изменённую дискету без скачивания копии?')) return
      media[slot] = disk
      reset()
    }
    test.onclick = () => {
      const bytes = new Uint8Array(trdSize)
      // LD A,A5h; LD (8000h),A; RET. The rest of the sector is a test pattern.
      bytes.set([0x3e, 0xa5, 0x32, 0, 0x80, 0xc9])
      for (let i = 6; i < 254; i++) bytes[i] = i
      bytes.set([77, 83], 254)
      insert({ bytes, protected: true, name: 'test.trd', dirty: false })
    }
    open.onclick = () => file.click()
    file.onchange = async () => {
      const image = file.files?.[0]
      if (!image) return
      file.value = ''
      const unit = slot
      if (image.size !== trdSize) return alert('Нужен образ TRD размером 655 360 байт')
      try {
        const bytes = new Uint8Array(await image.arrayBuffer())
        if (box.isConnected && slot === unit)
          insert({ bytes, protected: true, name: image.name, dirty: false })
      } catch {
        alert('Не удалось прочитать образ TRD')
      }
    }
    write.onchange = () => {
      media[slot]!.protected = !write.checked
      reset()
    }
    save.onclick = () => {
      const disk = media[slot]!
      download(disk.bytes.slice().buffer, disk.name.replace(/\.trd$/i, '') + '-copy.trd')
      disk.dirty = false
      show()
    }
    eject.onclick = () => insert()
    show()
    return (state: RetroFrame['disk'], patches: Patch[] = []) => {
      for (const { unit, offset, bytes } of patches) {
        const disk = media[unit]!
        disk.bytes.set(bytes, offset)
        disk.dirty = true
      }
      if (patches.length) show()
      if (!state) return
      const { unit, track, side, sector, status, drq, irq, read, written, error } = state
      output.textContent =
        (unit < 0 ? '—' : 'ABCD'[unit]) +
        ' · ' +
        track +
        '/' +
        side +
        '/' +
        sector +
        ' · ' +
        hex(status, 2) +
        'h\nDRQ ' +
        Number(drq) +
        ' · INTRQ ' +
        Number(irq) +
        '\nЧтение ' +
        read +
        ' · Запись ' +
        written +
        (error ? '\n' + error : '')
    }
  }
  return { media, controls, discard }
}
