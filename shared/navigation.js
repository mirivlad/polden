// The container supplies trusted destinations. Keep the current document open
// when switching tools, including documents with unsaved local edits.
const home = document.getElementById('platform-home')
const { cad, sim, pcb, app, session: account } = home.dataset
const current = location.pathname === '/pcb.html' ? 'pcb' :
  location.pathname === '/platform/device.html' ? 'device' :
  location.pathname.startsWith('/platform/') ? 'platform' : app
const apps = [
  ['cad', 'САПР', 'Модели и чертежи', cad],
  ['sim', 'СИМ', 'Схемы и симуляция', sim],
  ['pcb', 'ПП', 'Печатные платы', pcb],
  ['device', 'Проект устройства', 'Схема, плата и корпус', new URL('/platform/device.html', home.href).href],
]
home.setAttribute('aria-label', 'Полдень · На главную')
home.title = 'На главную Полдня'
home.innerHTML = `<svg viewBox="0 0 42 42" width="30" height="30" aria-hidden="true">
  <rect width="42" height="42" rx="11" fill="#153953"/>
  <path d="M7 25h28m-24 5h20" stroke="#75ddd1" stroke-width="2.5"/>
  <path d="M11 21a10 10 0 0 1 20 0" fill="#ffc161"/>
</svg><span>Полдень</span>`

const menu = document.createElement('details')
menu.id = 'suite-apps'
menu.className = 'suite-menu'
const summary = document.createElement('summary')
summary.textContent = apps.find(([id]) => id === current)?.[1] || 'Программы'
summary.title = 'Переключить программу'
const list = document.createElement('div')
list.className = 'suite-list'
for (const [id, name, description, url] of apps) {
  const item = document.createElement(id === current ? 'span' : 'a')
  item.dataset.suiteTool = id
  if (id === current) item.setAttribute('aria-current', 'page')
  else {
    item.href = url
    item.target = '_blank'
    item.rel = 'noopener noreferrer'
  }
  const label = document.createElement('span')
  label.textContent = name
  const hint = document.createElement('small')
  hint.textContent = description
  label.append(hint)
  item.append(label)
  list.append(item)
}
menu.append(summary, list)
if (window === parent && location.pathname !== '/session.html') home.after(menu)

if (app === 'cad') {
  const devices = list.querySelector('[data-suite-tool=device]').cloneNode()
  devices.textContent = 'Проекты устройств'
  document.getElementById('account-projects').after(devices)
}

// A tool without session-read permission can still link to the account page.
const allowed = document.querySelector('script[data-account]')?.dataset.sites.split(' ')
if (window === parent && account && !allowed?.includes(location.origin) && ['sim', 'pcb'].includes(app)) {
  const link = document.createElement('a')
  link.id = 'suite-account'
  link.href = account + '/session.html'
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.textContent = 'Учётная запись'
  home.closest('header').append(link)
}

function closeMenus(except) {
  for (const open of document.querySelectorAll('.suite-menu[open], #account-menu[open]'))
    if (open !== except) open.open = false
}
document.addEventListener('click', event => closeMenus(event.target.closest('summary')?.parentElement))
document.addEventListener('focusin', event => closeMenus(event.target.closest('details')))
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  const open = document.querySelector('.suite-menu[open], #account-menu[open]')
  if (!open) return
  event.preventDefault()
  event.stopPropagation()
  closeMenus()
  open.querySelector('summary').focus()
}, true)
