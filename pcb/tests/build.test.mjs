import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { checkBoard } from '../dist/board.js'
import { routed } from '../dist/copper.js'
test('Standalone editor includes both entry points and reads previous board versions', async () => {
  assert.equal(await readFile('dist/index.html', 'utf8'), await readFile('dist/pcb.html', 'utf8'))
  const { title, width, height, parts, nets } = checkBoard(
    JSON.parse(await readFile('../sim/tests/pcb/divider.ppcb')),
  )
  const first = checkBoard({ format: 'polden.pcb/1', title, width, height, parts, nets })
  const second = checkBoard({
    ...first,
    format: 'polden.pcb/2',
    mechanics: { thickness: 1.6, holes: [], connectors: [] },
  })
  const third = checkBoard(routed(second))
  assert.equal(third.format, 'polden.pcb/3')
  assert.deepEqual(third.parts, first.parts)
})
