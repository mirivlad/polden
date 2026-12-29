// Yamaha YM2149, register interface and fixed-level tones. Time is counted
// in master-clock periods after SEL. Noise/envelope and parallel I/O are not synthesized.
export function ym2149(masterHz: number) {
  const regs = new Uint8Array(16)
  const masks = [255, 15, 255, 15, 255, 15, 31, 255, 31, 31, 31, 255, 255, 15, 255, 255]
  let selected = -1
  const changed = [0, 0, 0]
  return {
    access(mode: number, byte: number, enabled: boolean, now: number) {
      // BDIR, BC2, BC1. Upper address inputs and DA7..DA4 are sampled on latch.
      if (mode === 1 || mode === 4 || mode === 7) {
        selected = enabled && byte < 16 ? byte : -1
        return
      }
      if (selected < 0) return
      if (mode === 3) return regs[selected]
      if (mode === 6) {
        const value = byte & masks[selected]
        const diff = value ^ regs[selected]
        regs[selected] = value
        if (!diff) return
        for (let i = 0; i < 3; i++)
          if (selected >> 1 === i || (selected === 7 && diff & (9 << i)) || selected === 8 + i)
            changed[i] = now
      }
    },
    snapshot(now: number) {
      const channels = changed.map((start, i) => {
        const period = regs[2 * i] + 256 * regs[2 * i + 1]
        const volume = regs[8 + i]
        const unsupported = volume & 16 ? 'Огибающая' : !(regs[7] & (8 << i)) ? 'Шум' : ''
        const active = !!volume && !unsupported && !(regs[7] & (1 << i)) && period > 0
        const elapsed = now - start
        const half = 8 * period
        const edges = active ? Math.floor(elapsed / half) : 0
        const level = active && edges % 2 ? volume : 0
        // Measure the spacing of two rising edges of this output after the last change.
        const rising = Math.floor((edges + 1) / 2)
        const span = (rising - 1) * 2 * half
        return {
          level,
          peak: edges ? volume : 0,
          hz: rising >= 2 ? ((rising - 1) * masterHz) / span : 0,
          unsupported: volume ? unsupported : '',
        }
      })
      return { masterHz, selected, regs: regs.slice(), channels }
    },
  }
}
