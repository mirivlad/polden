// HD44780, write-only 4-bit interface. Time is in CPU cycles, not render frames.
export class LCD1602 {
  private ram = new Uint8Array(128).fill(32)
  private cursor = 0
  private shift = 0
  private direction = 1
  private enabled = false
  private rising = -1
  private init = 0
  private first = -1
  private ready = 0
  constructor(private hz: number) {}
  lines() {
    return [0, 64].map((start) =>
      Array.from({ length: 16 }, (_, i) => {
        const code = this.ram[start + ((this.shift + i + 40) % 40)]
        return !this.enabled
          ? ' '
          : code === 255
            ? '█'
            : code >= 32 && code < 127
              ? String.fromCharCode(code)
              : '·'
      }).join(''),
    )
  }
  signal(cycle: number, e: number, rs: number, rw: number, nibble: number) {
    if (e === 1) {
      if (this.rising < 0) this.rising = cycle
      return
    }
    const width = cycle - this.rising
    if (this.rising < 0) return
    this.rising = -1
    if (e !== 0 || rw !== 0 || rs < 0 || nibble < 0 || width < this.hz * 230e-9 || cycle < this.ready) return
    if (this.init < 4) {
      if (rs) return
      if (nibble === 3) this.init = Math.min(this.init + 1, 3)
      else if (nibble === 2 && this.init === 3) this.init = 4
      else this.init = 0
      return
    }
    const half = rs * 16 + nibble
    if (this.first < 0) {
      this.first = half
      return
    }
    const high = this.first
    this.first = -1
    if (high >> 4 !== rs) return
    const byte = ((high & 15) << 4) | nibble
    this.ready = cycle + this.hz * (!rs && byte >= 1 && byte <= 3 ? 0.00152 : 0.000037)
    if (rs) {
      this.ram[this.cursor] = byte
      this.cursor = (this.cursor + this.direction) & 127
    } else if (byte & 128) this.cursor = byte & 127
    else if (byte & 64) return
    else if (byte & 32) {
      if (byte & 16) this.init = 0
    } else if (byte & 16) {
      const increment = byte & 4 ? 1 : -1
      if (byte & 8) this.shift = (this.shift + 40 - increment) % 40
      else this.cursor = (this.cursor + increment) & 127
    } else if (byte & 8) this.enabled = !!(byte & 4)
    else if (byte & 4) this.direction = byte & 2 ? 1 : -1
    else if (byte) {
      if (byte === 1) this.ram.fill(32)
      this.cursor = this.shift = 0
    }
  }
}
