// The server sets these attributes only for the configured platform installation.
const settings = document.querySelector('script[data-account]')
if (window === parent && settings?.dataset.sites.split(' ').includes(location.origin)) {
  const account = settings.dataset.account
  // The old CAD hostname may now serve the platform. Keep existing links
  // working, with a fixed destination and no user-supplied return URL.
  const editor = document.getElementById('launch-cad')
  if (account === location.origin && editor?.href && /^#(public-project|account-verify|account-reset)=[a-zA-Z0-9_-]{43}$/.test(location.hash))
    location.replace(new URL('/' + location.hash, editor.href))

  const header = document.querySelector('header')
  const home = document.getElementById('platform-home')
  function destination(text, href) {
    const link = document.createElement('a')
    link.href = href
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = text
    return link
  }
  const login = destination('Войти', account + '/session.html')
  login.id = 'suite-account'
  const userMenu = document.createElement('details')
  userMenu.id = 'suite-user'
  userMenu.className = 'suite-menu'
  const summary = document.createElement('summary')
  const email = document.createElement('span')
  summary.append(email)
  const list = document.createElement('div')
  list.className = 'suite-list'
  const session = destination('Учётная запись', login.href)
  const logout = destination('Выйти…', login.href + '#logout')
  logout.className = 'suite-exit'
  if (home) list.append(destination('Проекты устройств', new URL('/platform/device.html', home.href)))
  list.append(session, logout)
  userMenu.append(summary, list)
  header.append(login)
  const projects = document.querySelector('#projects h2')
  const projectLink = login.cloneNode()
  if (projects) {
    projectLink.id = 'project-account'
    projects.after(projectLink)
  }

  let version = 0
  function render(text, title, id = '') {
    if (settings.dataset.userId !== id) {
      settings.dataset.userId = id
      dispatchEvent(new Event('polden-account'))
    }
    const signedIn = id && id !== 'guest'
    if (signedIn && !userMenu.isConnected) login.replaceWith(userMenu)
    if (!signedIn && userMenu.isConnected) {
      userMenu.open = false
      userMenu.replaceWith(login)
    }
    const label = signedIn ? email : login
    label.textContent = text
    label.title = title
    projectLink.textContent = text
    projectLink.title = title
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
