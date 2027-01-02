// The server sets these attributes only for the configured platform installation.
const settings = document.querySelector('script[data-account]')
if (window === parent && settings?.dataset.sites.split(' ').includes(location.origin)) {
  const account = settings.dataset.account
  // The old CAD hostname may now serve the platform. Keep existing links
  // working, with a fixed destination and no user-supplied return URL.
  const editor = document.getElementById('launch-cad')
  if (account === location.origin && editor?.href && /^#(public-project|account-verify|account-reset)=[a-zA-Z0-9_-]{43}$/.test(location.hash))
    location.replace(new URL('/' + location.hash, editor.href))

  const link = document.createElement('a')
  link.id = 'suite-account'
  link.href = account + '/session.html'
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.style.cssText =
    'color:#006f68;font:600 14px system-ui;max-width:min(16vw,220px);overflow:hidden;white-space:nowrap;text-overflow:ellipsis'
  const home = document.getElementById('platform-home')
  if (home) home.after(link)
  else {
    link.style.marginLeft = 'auto'
    link.style.maxWidth = '50vw'
    document.querySelector('header').append(link)
  }
  const links = [link]
  const projects = document.querySelector('#projects h2')
  if (projects) {
    const copy = link.cloneNode()
    copy.id = 'project-account'
    copy.style.cssText = 'display:block;margin-bottom:12px;color:#006f68'
    projects.after(copy)
    links.push(copy)
  }

  let version = 0
  function render(text, title, id = '') {
    if (settings.dataset.userId !== id) {
      settings.dataset.userId = id
      dispatchEvent(new Event('polden-account'))
    }
    for (const a of links) {
      a.textContent = text
      a.title = title
    }
  }
  async function refresh() {
    const current = ++version
    if (!navigator.onLine) {
      render('Локально', 'Сеть отключена')
      return
    }
    try {
      const response = await fetch(account + '/api/v1/workspace/session', {
        cache: 'no-store',
        credentials: 'include',
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      })
      if (!response.ok) throw Error()
      const user = await response.json()
      if (current !== version) return
      if (user) render(user.email, user.email + ' · Управление сеансом и выход', user.id)
      else render('Войти', 'Войти в Полдень', 'guest')
    } catch {
      if (current === version) render('Локально', 'Не удалось проверить сеанс. Открыть страницу входа')
    }
  }
  for (const name of ['focus', 'online', 'offline', 'pageshow']) addEventListener(name, refresh)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh()
  })
  setInterval(() => {
    if (!document.hidden) refresh()
  }, 12000)
  refresh()
}
