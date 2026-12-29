import type { Medium } from '../../components/fdc'
import { verified } from './project'
import { computer } from './z80'

const patches: { unit: number; offset: number; bytes: Uint8Array }[] = []
let board: ReturnType<typeof computer>
onmessage = async ({ data }) => {
  try {
    let stopped = false
    if (data.project) {
      const p = await verified(data.project)
      const binary = await fetch('z80.wasm')
      if (!binary.ok) throw Error('Не удалось загрузить ядро Z80')
      const media: (Medium | undefined)[] = data.media ?? []
      media.forEach((disk, unit) => {
        if (disk)
          disk.onWrite = (offset) =>
            patches.push({ unit, offset, bytes: disk.bytes.slice(offset, offset + 256) })
      })
      board = computer(p, await WebAssembly.compile(await binary.arrayBuffer()), media)
      stopped = data.breakpoint === 0
    } else if (data.inspect) {
      postMessage({ frame: board.state(data.address, data.analyze), inspect: true })
      return
    } else {
      for (const contact of data.contacts ?? []) board.key(contact.id, contact.value)
      if (data.input) board.key(data.input.id, data.input.value)
      stopped = board.advance(
        data.tick ? 1 : data.step ? 300000 : Math.max(1, Math.floor(board.hz / 100)),
        data.breakpoint,
        data.step && !data.tick,
      )
    }
    postMessage({ frame: board.state(data.address, data.analyze), stopped, patches: patches.splice(0) })
  } catch (e) {
    postMessage({ error: (e as Error).message })
  }
}
