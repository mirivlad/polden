import { resolvePinBoard } from './pin-board'
import { memoryLines, roleOf, type Part } from '../../components/part'
import { Problem, type Project, type Component } from './project'

export function electricalRules(p: Project, nets: Map<string, string>, board = resolvePinBoard(p, nets)) {
  const issues: Problem[] = [...(board?.issues ?? [])]
  const net = (c: Component, k: string) => nets.get(c.id + '.' + k)!
  const sources = p.components.filter((c) => c.model === 'V')
  const cpu = p.components.find((c) => c.model === 'Z80')
  const taps = p.components.filter((c) => c.model === 'TAP')
  const degree = new Map<string, number>()
  for (const n of nets.values()) degree.set(n, (degree.get(n) ?? 0) + 1)
  const windows = new Map<number, string>()
  const outputs = new Map<string, string>()
  const loads = new Map<string, { key: string; r: Part['ratings'] }[]>()
  function issue(c: Component, description: string, code = 'error') {
    const label = code === 'error' ? 'Ошибка' : code === 'warning' ? 'Предупреждение' : 'Ограничение модели'
    issues.push(new Problem(code, label + ' · ' + c.id + ' · ' + description, c.id))
  }
  for (const c of p.components) {
    const part = c.part
    if (!part) continue
    for (const pin of part.package.pins) {
      const k = roleOf(part, pin.number)
      const n = net(c, k)
      if (pin.direction === 'input' || pin.direction === 'io') {
        const inputs = loads.get(n) ?? []
        inputs.push({ key: c.id + '.' + k, r: part.ratings })
        loads.set(n, inputs)
      }
    }
  }
  for (const c of p.components) {
    const part = c.part
    if (!part) continue
    const r = part.ratings
    if (c.model === 'SCR')
      issue(c, 'эквивалент PNP + NPN · без пробоя, нагрева и паспортных пределов', 'limit')
    if (c.model === 'REF') issue(c, 'только УГО и паспорт, поведение не задано', 'limit')
    if (c.model === 'Q' || c.model === 'D' || ['NMOS', 'PMOS', 'PNP'].includes(c.model)) {
      if (!c.modelResource && !part.behavior.parameters)
        issue(c, 'параметры типовой модели, без сверки с паспортом', 'limit')
    }
    if (r.resistanceOhm !== undefined || r.powerMw !== undefined)
      issue(c, 'сопротивление и мощность в паспорте справочные', 'limit')
    let unknown = false
    for (const pin of part.package.pins) {
      const k = roleOf(part, pin.number)
      const n = net(c, k)
      const key = c.id + '.' + k
      if (pin.direction === 'output') {
        if (outputs.has(n)) issue(c, 'два активных выхода ' + outputs.get(n) + ' и ' + key)
        outputs.set(n, key)
        if (sources.some((s) => [net(s, 'p'), net(s, 'n')].includes(n)))
          issue(c, key + ' соединён с шиной питания')
      }
      // Shared data lines are checked per possible driver. /CE conflicts are checked by the board.
      if (pin.direction === 'output' || pin.direction === 'tristate' || pin.direction === 'io') {
        let current = 0
        for (const load of loads.get(n) ?? []) {
          if (load.key === key) continue
          const input = load.r
          if (
            (r.lowOutV ?? -Infinity) > (input.lowInV ?? Infinity) ||
            (r.highOutV ?? Infinity) < (input.highInV ?? -Infinity)
          )
            issue(c, 'несовместимые уровни ' + key + ' и ' + load.key)
          if (
            [input.inputMa, input.highInV, input.lowInV, r.lowOutV, r.highOutV, r.outputMa].includes(
              undefined,
            )
          )
            unknown = true
          current += input.inputMa ?? 0
        }
        if (current > (r.outputMa ?? Infinity)) issue(c, 'перегрузка ' + key + ' · ' + current + ' мА')
      }
      if (pin.direction === 'input' && degree.get(n) === 1)
        issue(c, 'свободный вход №' + pin.number + ' ' + pin.label, 'warning')
      if (pin.direction === 'power' && !sources.some((s) => net(s, 'p') === n))
        issue(c, 'нет питания №' + pin.number + ' ' + pin.label)
      if (pin.direction === 'ground' && !sources.some((s) => net(s, 'n') === n))
        issue(c, 'не подключён общий вывод №' + pin.number)
    }
    if (unknown) issue(c, 'недостаточно данных для полной проверки уровней и тока', 'limit')
    if (part.behavior.ports.vcc) {
      const supply = sources.find((s) => net(s, 'p') === net(c, 'vcc') && net(s, 'n') === net(c, 'gnd'))
      if (!supply || net(c, 'vcc') === net(c, 'gnd')) issue(c, 'проверьте VCC и GND одного источника')
      else if (supply.params.value < (r.minV ?? 0) || supply.params.value > (r.maxV ?? Infinity))
        issue(c, 'питание ' + supply.params.value + ' В вне диапазона')
      else if (r.minV === undefined || r.maxV === undefined) issue(c, 'диапазон питания неизвестен', 'limit')
    }
    if (board || (c.model !== 'ROM' && c.model !== 'RAM')) continue
    if (!cpu || taps.length !== 1) {
      issue(c, 'нужны Z80 и один разветвитель шин')
      continue
    }
    const tap = taps[0]
    const lines = [...memoryLines, 'rd', 'wr']
    const distinct = [
      ...lines.map((k) => net(tap, k)),
      ...['vcc', 'gnd', 'a', 'd', 'ctrl', 'int'].map((k) => net(cpu, k)),
    ]
    if (new Set(distinct).size !== distinct.length)
      issue(c, 'замыкание линий разветвителя или шин процессора')
    for (const role of ['a', 'd', 'ctrl'])
      if (net(tap, role) !== net(cpu, role)) issue(tap, 'подключите ' + role.toUpperCase() + ' к Z80')
    for (const role of memoryLines)
      if (net(c, role) !== net(tap, role))
        issue(c, 'проверьте №' + part.behavior.ports[role] + ' ' + role.toUpperCase())
    if (net(c, 'oe') !== net(tap, 'rd')) issue(c, 'подключите /OE к RD')
    if (c.model === 'RAM' && net(c, 'we') !== net(tap, 'wr')) issue(c, 'подключите /WE к WR')
    if (c.model === 'ROM') {
      const hold = part.behavior.ports.vpp ? 'vpp' : 'we'
      if (net(c, hold) !== net(c, 'vcc'))
        issue(c, 'подключите ' + (hold === 'we' ? '/WE' : 'VPP') + ' к VCC для чтения')
      if (!c.firmware) issue(c, 'не загружен BIN', 'warning')
    }
    if (net(c, 'vcc') !== net(cpu, 'vcc') || net(c, 'gnd') !== net(cpu, 'gnd'))
      issue(c, 'подключите питание к шинам процессора')
    const selects = p.components
      .filter((d) => d.model === 'DEC')
      .flatMap((d) => [0, 1].filter((i) => net(d, 'y' + i) === net(c, 'cs')).map((i) => ({ d, i })))
    if (selects.length !== 1 || distinct.includes(net(c, 'cs'))) issue(c, 'проверьте /CE и выход дешифратора')
    for (const { d, i } of selects) {
      if (d.params['size' + i] !== 32768 || d.params['base' + i] % 32768)
        issue(c, 'нужно выровненное окно 32768 байт')
      else {
        const base = d.params['base' + i]
        const other = windows.get(base)
        if (other) issue(c, 'конфликт драйверов D с ' + other + ' · окно ' + base)
        windows.set(base, c.id)
      }
    }
    // A conservative board budget, not the silicon's setup/hold specification.
    const budget = 1e9 / cpu.params.frequency
    if (r.accessNs !== undefined && r.accessNs > budget)
      issue(c, 'tACC ' + r.accessNs + ' нс превышает бюджет ' + budget.toFixed(1) + ' нс')
    issue(
      c,
      (r.accessNs === undefined ? 'tACC неизвестно' : 'бюджет чтения — один такт') +
        ' · без задержки дешифратора, setup/hold и нагрузки' +
        (c.model === 'ROM' ? ' · только чтение' : ''),
      'limit',
    )
  }
  return issues
}
