import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const out = process.argv[2]
if (!out) throw Error('Укажите каталог для сборки главной страницы')
mkdirSync(out, { recursive: true })
for (const name of ['index.html', 'home.css', 'account.js', 'device.html', 'device.css', 'device.js', 'device-ui.js'])
  copyFileSync(new URL(name, import.meta.url), join(out, name))
