import { verified } from './project'
import { board } from './avr'
import { pico } from './pico'
import { pico2 } from './pico2'
let device: ReturnType<typeof board | typeof pico | typeof pico2>
// One outstanding request. The UI controls backpressure and can terminate even a stuck firmware.
onmessage = async ({ data }) => {
  try {
    if (data.project) {
      const p = await verified(data.project)
      if (p.components.some((c) => c.model === 'PICO2')) {
        const binary = await fetch('rv32.wasm')
        if (!binary.ok) throw Error('Не удалось загрузить ядро RISC-V')
        device = pico2(p, await WebAssembly.compile(await binary.arrayBuffer()))
      } else device = p.components.some((c) => c.model === 'PICO') ? pico(p) : board(p)
    }
    if (data.inspect) {
      postMessage({ inspect: true, frame: device.state(data.address) })
      return
    }
    if (data.input) device.change(data.input.id, data.input.value)
    const stopped = data.project
      ? data.breakpoint === device.state().pc
      : device.advance(data.step ? 1 : device.blockCycles, data.breakpoint)
    postMessage({ frame: device.state(data.address), stopped })
  } catch (err) {
    postMessage({ error: (err as Error).message })
  }
}
