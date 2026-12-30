import { electricalRules } from './erc'
import { poweredModel } from './catalog'
import { action, accepts, resistances, switchResistance } from './controls'
export { intervals } from './controls'
import { independent, logic } from './catalog'
import { generate, logicNets, mixedExample } from './mixed'
export { mixedExample }
import { blockLines } from './spice'
import { readModel } from './resources'
export { check, verified } from './project'
import { blank, blockOf, pinPositions, Problem, type Project } from './project'
export function example(rc = true) {
  const p = blank(rc ? 'Заряд конденсатора' : 'Делитель напряжения')
  p.components = [
    { id: 'V1', model: 'V', turn: 1, x: -160, y: 0, params: { value: 5 } },
    { id: 'R1', model: 'R', turn: 0, x: 0, y: -100, params: { value: 1000 } },
    {
      id: rc ? 'C1' : 'R2',
      model: rc ? 'C' : 'R',
      turn: 1,
      x: 160,
      y: 0,
      params: { value: rc ? 1e-6 : 1000 },
    },
    { id: 'G1', model: 'G', turn: 0, x: 0, y: 100, params: {} },
  ]
  const right = p.components[2].id
  p.wires = [
    { id: 'W1', a: 'V1.p', b: 'R1.a', bends: [{ x: -160, y: -100 }] },
    { id: 'W2', a: 'R1.b', b: right + '.a', bends: [{ x: 160, y: -100 }] },
    { id: 'W3', a: 'V1.n', b: 'G1.g', bends: [{ x: -160, y: 100 }] },
    { id: 'W4', a: right + '.b', b: 'G1.g', bends: [{ x: 160, y: 100 }] },
  ]
  p.probes = [
    { id: 'A', at: right + '.a', reference: null, quantity: 'V' },
    { id: 'B', at: 'V1.p', reference: null, quantity: 'V' },
  ]
  if (rc) p.experiments[0].mode = 'tran'
  return p
}
export function networks(p: Project) {
  const nodes = new Map<string, string>()
  for (const c of p.components) for (const pin of pinPositions(c, p)) nodes.set(pin.key, pin.key)
  for (const j of p.junctions) nodes.set(j.id, j.id)
  const merge = (a: string, b: string) => {
    const from = nodes.get(a)!,
      to = nodes.get(b)!
    if (from !== to) for (const [key, value] of nodes) if (value === from) nodes.set(key, to)
  }
  for (const { a, b } of p.wires) merge(a, b)
  const names = new Map<string, string>()
  const name = (key: string, text: string) => {
    const previous = names.get(text)
    if (previous) merge(previous, key)
    names.set(text, key)
  }
  for (const c of p.components) {
    if (c.model === 'PWR') name(c.id + '.p', 'VCC')
    if (c.model === 'G') name(c.id + '.g', 'GND')
  }
  for (const label of p.labels) if (label.at) name(label.at, label.text)
  return nodes
}
export function erc(p: Project) {
  const issues = electricalRules(p, networks(p))
  if (!p.components.some(poweredModel)) issues.push(...wiringProblems(p).filter((i) => i.code !== 'probe'))
  else if (!p.components.some((c) => c.part))
    issues.push(
      new Problem(
        'limit',
        'Ограничение модели · для модулей без паспорта электрические параметры не проверяются',
      ),
    )
  return issues
}
export function wiringProblems(p: Project) {
  const problems: Problem[] = []
  const connected = new Set(p.wires.flatMap((w) => [w.a, w.b]))
  for (const label of p.labels) if (label.at) connected.add(label.at)
  const analog = p.components.some((c) => !logic.includes(c.model) || ['ADC', 'DAC'].includes(c.model))
  if (analog && !p.components.some((c) => c.model === 'G'))
    problems.push(new Problem('ground', 'Добавьте землю и соедините её с минусом источника.'))
  for (const c of p.components) {
    for (const pin of pinPositions(c, p)) {
      if (
        !connected.has(pin.key) &&
        !(
          ['NAND4', 'TTL'].includes(c.model) &&
          (pin.key.startsWith(c.id + '.y') || pin.key.startsWith(c.id + '.nc'))
        ) &&
        !(c.model === 'X' && p.probes.some((q) => q.at === pin.key || q.reference === pin.key))
      )
        problems.push(new Problem('unwired', 'Подключите вывод ' + pin.key, c.id))
    }
  }
  if (!p.probes.length) problems.push(new Problem('probe', 'Выберите щуп A и нажмите на вывод схемы.'))
  return problems
}
export function compile(p: Project, state?: Record<string, number>) {
  if (state && Object.values(state).some((value) => !Number.isFinite(value)))
    throw Error('Неверное состояние устройства')
  if (p.components.some(poweredModel)) throw new Problem('mode', 'Включите питание устройства.')
  const issues = wiringProblems(p)
  if (issues.length) throw issues[0]
  const nodes = networks(p)
  const error = electricalRules(p, nodes).find((i) => i.code === 'error')
  if (error) throw error
  const ground = p.components.filter((c) => c.model === 'G')
  const hasLogic = p.components.some((c) => logic.includes(c.model))
  const names = new Map(ground.map((c) => [nodes.get(c.id + '.g')!, '0']))
  const net = (key: string) => {
    const root = nodes.get(key)!
    if (!names.has(root)) names.set(root, 'n' + names.size)
    return names.get(root)!
  }
  const lines = ['Polden SIM v1', '.options temp=27']
  const e = p.experiments[0]
  const digitalNodes = logicNets(p, net)
  const labels: Record<string, string> = {}
  for (const c of p.components)
    for (const pin of pinPositions(c, p)) {
      const n = net(pin.key)
      if (digitalNodes.has(n)) labels[n] ??= pin.key
    }
  const groups: string[][] = []
  let expanded = p.components.length
  const branches = new Map<string, string>()
  const sources = new Map<string, string>()
  const definitions = new Set<string>()
  for (const [index, c] of p.components.entries()) {
    if (c.model === 'G' || c.model === 'PWR') continue
    const pins = pinPositions(c, p).map((pin) => net(pin.key))
    groups.push(pins)
    const { model, params: a } = c,
      v = a.value,
      no = index + 1
    if (model === 'REF') throw new Problem('model', c.id + ' · для справочного УГО нет модели расчёта', c.id)
    if (logic.includes(model)) {
      if (c.hdl) expanded += c.hdl.gates.length + 3
      if (a.delay <= 0) throw new Problem('delay', 'Задержка должна быть положительной', c.id)
      lines.push(...generate(c, no, pins, state))
      continue
    }
    if (model === 'X') {
      const block = blockOf(p, c)
      if (state && block.parts.some((part) => !part.id.startsWith('R')))
        throw Error('Для реактивных подсхем используйте конечный расчёт.')
      expanded += block.parts.length - 1
      const name = 'block' + no
      lines.push(['X' + no, ...pins, name].join(' '))
      definitions.add(blockLines(block, name, a).join('\n'))
      continue
    }
    if (model === 'POT') {
      const [top, bottom] = resistances(v, a.position)
      lines.push(
        'Rtop' + no + ' ' + pins[0] + ' ' + pins[2] + ' ' + top,
        'Rbottom' + no + ' ' + pins[2] + ' ' + pins[1] + ' ' + bottom,
      )
      continue
    }
    if (pins[0] === pins[1]) throw new Problem('short', 'Выводы ' + c.id + ' замкнуты', c.id)
    let name = model + no,
      body = ''
    if (independent(model) || model === 'M') {
      name = (model.startsWith('I') ? 'I' : 'V') + no
      if (name.startsWith('V')) branches.set(c.id, name.toLowerCase() + '#branch')
      if (model !== 'M') sources.set(c.id, name)
      const ac = (e.source === c.id || (!e.source && sources.size === 1)) && model !== 'M' ? 1 : 0
      body = model === 'M' ? '0' : 'DC ' + (a.offset ?? v) + ' AC ' + ac
      if (model.endsWith('sin'))
        body +=
          ' SIN(' +
          [a.offset, v, a.frequency, ...(state ? [0, 0, (state[c.id] ?? 0) * 360] : [])].join(' ') +
          ')'
      if (model.endsWith('pulse')) {
        if (state) throw Error('Для импульсного источника используйте конечный расчёт.')
        const width = a.duty / 100 / a.frequency - a.edge
        if (width <= 0 || width + 2 * a.edge >= 1 / a.frequency)
          throw new Problem('parameter', 'Фронт слишком длинный', c.id)
        body += ' PULSE(' + [a.offset, v, 0, a.edge, a.edge, width, 1 / a.frequency].join(' ') + ')'
      }
    } else if (c.modelResource) {
      const file = p.resources.find((r) => r.id === c.modelResource)!
      const m = readModel(file)
      if (m.type === 'SUBCKT') throw new Problem('model', 'Ожидается модель полупроводника', c.id)
      body = 'local' + no
      if (m.type === 'D') {
        name = 'D' + no
        definitions.add('.model ' + body + ' D(Is=' + m.Is + ' N=' + m.N + ')')
      } else definitions.add('.model ' + body + ' NPN(Is=' + m.Is + ' Bf=' + m.Bf + ')')
    } else if (model === 'SCR') {
      if (state)
        throw new Problem('mode', 'Для удержания тринистора используйте конечный переходный расчёт.', c.id)
      // Regenerative PNP/NPN pair. Only validated numeric parameters reach the netlist.
      const { Is, Bf, Rg, Rb } = c.part!.behavior.parameters!
      const [anode, cathode, gate] = pins
      const base = 'scrbase' + no
      const params = '(Is=' + Is + ' Bf=' + Bf + ' Cje=10p Cjc=2p Tf=2n)'
      definitions.add('.model scrp' + no + ' PNP' + params)
      definitions.add('.model scrn' + no + ' NPN' + params)
      lines.push(
        ['Qp' + no, gate, base, anode, 'scrp' + no].join(' '),
        ['Qn' + no, base, gate, cathode, 'scrn' + no].join(' '),
        ['Rb' + no, base, anode, Rb].join(' '),
        ['Rg' + no, gate, cathode, Rg].join(' '),
      )
      expanded += 3
      continue
    } else if (c.part?.behavior.parameters) {
      const params = c.part.behavior.parameters
      body = 'device' + no
      if (model === 'D') definitions.add('.model ' + body + ' D(Is=' + params.Is + ' N=' + params.N + ')')
      else if (model === 'Q' || model === 'PNP') {
        name = 'Q' + no
        definitions.add(
          '.model ' +
            body +
            ' ' +
            (model === 'Q' ? 'NPN' : 'PNP') +
            '(Is=' +
            params.Is +
            ' Bf=' +
            params.Bf +
            ')',
        )
      } else {
        name = 'M' + no
        pins.push(pins[2])
        definitions.add(
          '.model ' + body + ' ' + model + '(LEVEL=1 VTO=' + params.Vto + ' KP=' + params.Kp + ')',
        )
      }
    } else if (model === 'D' || model === 'LED') {
      name = 'D' + no
      body = 'model' + model
      definitions.add('.model ' + body + ' D(Is=' + (model === 'D' ? '1e-14 N=1' : '1e-20 N=2') + ')')
    } else if (model === 'PNP') {
      name = 'Q' + no
      body = 'pnp1'
      definitions.add('.model pnp1 PNP(Is=1e-14 Bf=100)')
    } else if (model === 'NMOS' || model === 'PMOS') {
      name = 'M' + no
      pins.push(pins[2])
      body = 'fet' + no
      definitions.add(
        '.model ' + body + ' ' + model + '(LEVEL=1 VTO=' + (model === 'PMOS' ? -2 : 2) + ' KP=0.01)',
      )
    } else if (model === 'Q') {
      body = 'npn1'
      definitions.add('.model npn1 NPN(Is=1e-14 Bf=100)')
    } else if (model === 'S') {
      name = 'R' + no
      body = String(switchResistance(a.closed))
    } else body = String(v)
    if (state && ['L', 'C'].includes(model)) body += ' IC=' + (state[c.id] ?? 0)
    lines.push([name, ...pins, body].join(' '))
  }
  const reached = new Set(['0', ...digitalNodes])
  for (let count = -1; count !== reached.size;) {
    count = reached.size
    for (const pins of groups) if (pins.some((n) => reached.has(n))) pins.forEach((n) => reached.add(n))
  }
  for (const c of p.components)
    if (pinPositions(c, p).some((pin) => !reached.has(net(pin.key))))
      throw new Problem('floating', 'Нет пути к земле у ' + c.id, c.id)
  const channels = p.probes.map((q) => {
    const [id, pin] = q.at.split('.')
    const key = q.quantity === 'A' ? branches.get(id) : net(q.at)
    if (q.reference && (digitalNodes.has(net(q.reference)) || (key && digitalNodes.has(key))))
      throw new Problem('probe', 'Оба вывода вольтметра должны быть аналоговыми', id)
    if (key && digitalNodes.has(key)) return { id: q.id, key, ref: '0', unit: 'лог.', sign: 1 }
    if (!key || q.quantity === 'logic')
      throw new Problem('probe', 'Установите щуп тока на источник напряжения или датчик тока', id)
    return {
      id: q.id,
      key,
      ref: q.reference ? net(q.reference) : '0',
      unit: q.quantity === 'A' ? 'А' : 'В',
      sign: q.quantity === 'A' && pin === 'n' ? -1 : 1,
    }
  })
  if (state)
    for (const [i, c] of p.components.entries()) {
      if (c.hdl) {
        for (const pin of ['q0', 'q1', 'q2', 'q3']) {
          const key = c.id + '.' + pin
          channels.push({ id: '@state:' + key, key: net(key), ref: '0', unit: 'лог.', sign: 1 })
        }
        continue
      }
      if (!['C', 'L', 'FF', 'LED'].includes(c.model)) continue
      const pins = pinPositions(c, p).map((pin) => net(pin.key))
      const coil = c.model === 'L',
        ff = c.model === 'FF'
      channels.push({
        id: (c.model === 'LED' ? '@LED:' : '@state:') + c.id,
        key: coil ? 'l' + (i + 1) + '#branch' : ff ? pins[2] : pins[0],
        ref: coil || ff ? '0' : pins[1],
        unit: ff ? 'лог.' : coil ? 'А' : 'В',
        sign: 1,
      })
    }
  lines.push(...definitions)
  const source = e.source ? sources.get(e.source) : [...sources.values()][0]
  if (hasLogic && e.mode !== 'tran')
    throw new Problem('mode', 'Для цифровых устройств выберите переходный процесс')
  if (!source && !hasLogic) throw new Problem('source', 'Выберите независимый источник.')
  const max = Math.min(e.mode === 'tran' && !hasLogic ? 110000 : 90000, Math.floor(1.5e6 / (expanded + 1)))
  if (e.mode === 'tran') {
    const cycles = p.components.reduce((sum, c) => sum + (c.params.frequency ?? 0) * e.stop, 0)
    if (cycles > max / 8)
      throw new Problem('limit', 'Слишком много периодов. Сократите интервал или уменьшите частоту.')
  }
  if (e.mode === 'op') lines.push('.op')
  else if (e.mode === 'tran' && e.stop / e.step <= max)
    lines.push(
      '.tran ' +
        e.step +
        ' ' +
        e.stop +
        ' 0 ' +
        e.step +
        (state && hasLogic && !p.components.some((c) => ['C', 'L'].includes(c.model)) ? '' : ' uic'),
    )
  else if (e.mode === 'dc' && e.stop > e.start && (e.stop - e.start) / e.step <= max)
    lines.push('.dc ' + source + ' ' + e.start + ' ' + e.stop + ' ' + e.step)
  else if (
    e.mode === 'ac' &&
    e.start > 0 &&
    e.stop > e.start &&
    Number.isInteger(e.step) &&
    Math.log10(e.stop / e.start) * e.step <= max
  )
    lines.push('.ac dec ' + e.step + ' ' + e.start + ' ' + e.stop)
  else throw new Problem('mode', 'Проверьте диапазон и шаг. Лимит точек ' + max)
  return { deck: lines.join('\n') + '\n.end\n', channels, mode: e.mode, hasLogic, labels }
}

// Only generated element numbers and checked numeric values reach ngspice.
export function alterations(p: Project, update: unknown, tick: number, time: number) {
  const change = action.parse(update)
  const index = p.components.findIndex((c) => c.id === change.id)
  const part = p.components[index]
  const value = change.value
  if (!part || !accepts(part, value) || change.tick !== tick || change.time !== time)
    throw new Problem('action', 'Некорректное действие в журнале.')
  const set = (prefix: string, n: number) => 'alter ' + prefix + (index + 1) + '=' + n
  switch (part.model) {
    case 'S':
      return [set('r', switchResistance(value))]
    case 'POT': {
      const [top, bottom] = resistances(part.params.value, value)
      return [set('rtop', top), set('rbottom', bottom)]
    }
    case 'SENSOR':
      return [set('v', value)]
    case 'BTN':
    case 'IN':
      return [set('vlogic', 5 * value)]
    default:
      throw new Problem('action', 'Нет управления у ' + part.id)
  }
}
