export async function installOffline() {
  if (!navigator.serviceWorker) throw Error('Для офлайн-работы нужен localhost или HTTPS')
  const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
  const pending = registration.installing
  if (pending)
    await new Promise<void>((resolve, reject) => {
      pending.onstatechange = () => {
        if (['installed', 'activated'].includes(pending.state)) resolve()
        if (pending.state === 'redundant') reject(Error('Не удалось сохранить приложение'))
      }
    })
  await navigator.serviceWorker.ready
  return registration
}
