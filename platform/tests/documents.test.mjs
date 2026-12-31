import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { open } from '../dist/project.js'
import { transfer } from '../dist/pcb-transfer.js'
import { housingModel } from '../dist/mechanical.js'

test('Read the original scheme and transfer it without running any editor', async () => {
  const scheme = await open(Uint8Array.from(await readFile('../sim/tests/v1/divider.psim')).buffer)
  const board = transfer(scheme)
  assert.ok(board.parts.length)
  assert.ok(housingModel(board))
})
