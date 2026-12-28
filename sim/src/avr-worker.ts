import { verified } from './project'
import { board } from './avr'

let device: ReturnType<typeof board>
// One outstanding request. The UI controls backpressure and can terminate even a stuck firmware.
onmessage = async ({ data }) => {
  try {
    if (data.project) device = board(await verified(data.project))
    if (data.input) device.change(data.input.id, data.input.value)
    const stopped = data.project
      ? data.breakpoint === 0
      : device.advance(data.step ? 1 : device.blockCycles, data.breakpoint)
    postMessage({ frame: device.state(), stopped })
  } catch (err) {
    postMessage({ error: (err as Error).message })
  }
}
