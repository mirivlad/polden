// The workspace serves these two editors from its own offline bundle.
export const embedded = parent !== window && location.hash === '#device'

export function deviceEditor(load: (bytes?: Uint8Array) => Promise<void>, save: () => string) {
  async function receive(event: MessageEvent) {
    if (
      event.source !== parent ||
      event.origin !== location.origin ||
      event.data?.type !== 'polden.device.open' ||
      !event.ports[0]
    )
      return
    removeEventListener('message', receive)
    const channel = event.ports[0]
    try {
      await load(event.data.bytes)
      channel.onmessage = ({ data }) => {
        if (data !== 'save') return
        try {
          channel.postMessage({ text: save() })
        } catch (e) {
          channel.postMessage({ error: (e as Error).message })
        }
      }
      channel.postMessage({ ready: true })
    } catch (e) {
      channel.postMessage({ error: (e as Error).message })
    }
  }
  addEventListener('message', receive)
  parent.postMessage('polden.device.ready', location.origin)
}
