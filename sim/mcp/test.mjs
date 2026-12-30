import assert from 'node:assert/strict'
import { mkdtemp, copyFile, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { open } from '../dist/project.js'

async function session(args, test) {
  const client = new Client({ name: 'sim-test', version: '1' })
  try {
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: ['mcp/server.mjs', ...args] }),
    )
    const { tools } = await client.listTools()
    async function call(name, params = {}, denied = false) {
      const r = await client.callTool({ name, arguments: params })
      assert.equal(!!r.isError, denied, name + ' ' + r.content[0].text.slice(0, 100))
      if (!denied) return JSON.parse(r.content[0].text)
    }
    await test(call, tools)
  } finally {
    await client.close()
  }
}
const dir = await mkdtemp(join(tmpdir(), 'polden-'))
try {
  const source = join(dir, 'amplifier.psim')
  const target = join(dir, 'copy.psim')
  await copyFile('dist/Examples/amplifier.psim', source)
  const original = await readFile(source)
  await session([source], async (call, tools) => {
    assert.deepEqual(tools.map((t) => t.name).sort(), ['check', 'read', 'replay', 'run'])
    assert.ok(tools.every((t) => t.annotations.readOnlyHint && !t.annotations.openWorldHint))
    assert.equal((await call('check')).version, 'polden.sim/1')
    await call('check', { path: target }, true)
    await call('read', { offset: 0, limit: 1 }, true)
    const result = await call('run')
    assert.equal(result.engine, 'ngspice')
    assert.equal(result.count, 1)
    assert.equal((await call('read', { offset: 0, limit: 1 })).x.length, 1)
    await call('read', { offset: 0, limit: 65 }, true)
    await call('run', { blocks: 65 }, true)
    await assert.rejects(stat(target), { code: 'ENOENT' })
  })
  await session(['dist/Examples/thermostat.psim'], async (call) => {
    assert.equal((await call('check')).current, true)
    const replay = await call('replay', {
      blocks: 8,
      actions: [
        { block: 4, id: 'HEAT1.fault', value: 1 },
        { block: 7, id: 'HEAT1.fault', value: 0 },
      ],
    })
    assert.equal(replay.count, 9)
    const { frames } = await call('read', { offset: 0, limit: 9 })
    assert.deepEqual(
      [3, 5, 8].map((i) => frames[i].heat[0].power),
      [5, 0, 5],
    )
    await call('replay', { blocks: 1, actions: [{ block: 1, id: 'LCD1', value: 1 }] }, true)
    await call('read', { offset: 0, limit: 1 }, true)
    for (let i = 0; i < 14; i++) assert.equal((await call('run')).count, 2)
    await call('run', {}, true)
  })
  await session([source, '--allow-variant', 'Нагрузка 1 кОм', '--copy', source], async (call) => {
    await call('save_variant', {}, true)
    assert.deepEqual(await readFile(source), original)
  })
  await session([source, '--allow-variant', 'Нагрузка 1 кОм', '--copy', target], async (call, tools) => {
    assert.equal(tools.find((t) => t.name === 'save_variant').annotations.readOnlyHint, false)
    await call('save_variant', { path: source }, true)
    assert.equal((await call('save_variant')).saved, true)
    const saved = await readFile(target)
    assert.equal((await stat(target)).mode & 0o777, 0o600)
    const project = await open(Uint8Array.from(saved).buffer)
    assert.equal(project.components.find((c) => c.id === 'R3').params.value, 1000)
    await call('save_variant', {}, true)
    assert.deepEqual(await readFile(target), saved)
    assert.deepEqual(await readFile(source), original)
  })
  console.log('MCP stdio · ngspice, AVR replay, quotas, read-only and exclusive copy passed')
} finally {
  await rm(dir, { recursive: true, force: true })
}
