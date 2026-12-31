import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const out = process.argv[2]
if (!out) throw Error('Укажите каталог для сборки главной страницы')
mkdirSync(out, { recursive: true })
copyFileSync(new URL('../shared/account.js', import.meta.url), join(out, 'account.js'))
for (const name of ['index.html', 'home.css', 'device.html', 'device.css', 'device.js', 'device-ui.js'])
  copyFileSync(new URL(name, import.meta.url), join(out, name))
