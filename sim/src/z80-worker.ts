import { verified } from './project'
import { computer } from './z80'

let board: ReturnType<typeof computer>
onmessage = async ({ data }) => {
  try {
    let stopped = false
    if (data.project) {
      const p = await verified(data.project)
      const binary = await fetch('z80.wasm')
      if (!binary.ok) throw Error('Не удалось загрузить ядро Z80')
      board = computer(p, await WebAssembly.compile(await binary.arrayBuffer()))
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
    postMessage({ frame: board.state(data.address, data.analyze), stopped })
  } catch (e) {
    postMessage({ error: (e as Error).message })
  }
}
