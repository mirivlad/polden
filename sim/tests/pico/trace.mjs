import { readFile } from 'node:fs/promises'
import { pico } from '../../dist/pico.js'
import { open } from '../../dist/project.js'
import { pico2 } from '../../dist/pico2.js'
const rv = process.env.PICO2 === '1'
const p = await open(await readFile(rv ? 'dist/Examples/pico2.psim' : 'dist/Examples/pico.psim'))
if (process.argv[2]) {
  const data = await readFile(process.argv[2])
  Object.assign(p.resources[0], { size: data.length, data: data.toString('base64') })
}
const b = rv ? pico2(p, new WebAssembly.Module(await readFile('dist/rv32.wasm'))) : pico(p)
const rows = []
for (let i = 0; i < 2400; i++) {
  if (i === 1850) b.change('HEAT1.fault', 1)
  if (i === 2000) b.change('HEAT1.fault', 0)
  if (i === 2200) b.change('ENABLE', 0)
  b.advance(rv ? 150000 : 125000)
  const f = b.state()
  if (f.serial.length > rows.length)
    rows.push([f.sample.code, f.levels.ENABLE, f.serial.at(-1), f.levels.LED1])
}
console.log(JSON.stringify(rows))
