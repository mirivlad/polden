import { z } from 'zod'

export const counterSource = `module counter(input clk, input rst, input en, output reg [3:0] q);
  always @(posedge clk) begin
    if (rst) q <= 4'd0;
    else if (en) q <= q + 4'd1;
  end
endmodule
`

// Wires 0..5 are rst, en, q[0..3]. Each gate appends one wire.
const gate = z.tuple([
  z.enum(['and', 'or', 'xor', 'inverter']),
  z.int().min(0).max(63),
  z.int().min(0).max(63),
])
export const verilogFormat = z.strictObject({
  source: z.string().max(4096),
  synthesis: z.literal('polden-verilog-1'),
  gates: z.array(gate).max(56),
  d: z.array(z.int().min(0).max(63)).length(4),
})
export const hdlFormat = verilogFormat.extend({
  synthesis: z.enum(['polden-verilog-1', 'polden-vhdl-1']),
  origin: z
    .strictObject({
      file: z
        .string()
        .min(1)
        .max(160)
        .regex(/^[^/\\:\x00-\x1f]+\.(v|vhd|vhdl)$/i),
      source: z.string().trim().min(1).max(256),
      license: z.string().trim().min(1).max(160),
    })
    .optional(),
})
type Module = z.infer<typeof hdlFormat>

// A single synchronous process. No macros, scripts, external files or arbitrary expressions.
export function synthesize(source: string, origin?: Module['origin']): Module {
  if (source.length > 4096) throw Error('Исходник длиннее 4096 символов')
  const vhdl = /^library\b/i.test(source.replace(/--[^\n]*/g, '').trimStart())
  if (origin && vhdl !== /\.vhdl?$/i.test(origin.file))
    throw Error('Язык исходника не соответствует расширению файла')
  const tokens = vhdl
    ? (source
        .replace(/--[^\n]*/g, '')
        .toLowerCase()
        .match(/[a-z_]\w*|\d+|<=|:=|"[01]+"|'[01]'|\S/g) ?? [])
    : (source.replace(/\/\/[^\n]*/g, '').match(/[a-zA-Z_]\w*|\d+'d\d+|\d+|<=|\S/g) ?? [])
  let at = 0
  function take(s: string) {
    for (const word of s.split(' ')) {
      if (tokens[at] !== word)
        throw Error('Ожидается «' + word + '», получено «' + (tokens[at] ?? 'конец') + '»')
      at++
    }
  }
  function literal() {
    const m = /^4'd(\d{1,2})$/.exec(tokens[at++])
    if (!m || +m[1] > 15) throw Error("Нужна константа от 4'd0 до 4'd15")
    return +m[1]
  }
  let reset: number, low: boolean, op: string, value: number
  if (vhdl) {
    const bits = () => {
      const m = /^"([01]{4})"$/.exec(tokens[at++])
      if (!m) throw Error('Нужны четыре бита в двойных кавычках')
      return parseInt(m[1], 2)
    }
    take('library ieee ; use ieee . std_logic_1164 . all ; use ieee . numeric_std . all ; entity')
    const name = tokens[at++] ?? ''
    if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(name)) throw Error('Проверьте имя entity')
    take(
      'is port ( clk , rst , en : in std_logic ; q : out unsigned ( 3 downto 0 ) := "0000" ) ; end entity ;',
    )
    take('architecture rtl of ' + name + ' is begin process ( clk ) begin if rising_edge ( clk ) then')
    take("if rst = '1' then q <=")
    reset = bits()
    take('; elsif en =')
    low = tokens[at] === "'0'"
    take(low ? "'0'" : "'1'")
    take('then q <= q')
    op = tokens[at++]
    if (op === 'xor') op = '^'
    else if (!['+', '-'].includes(op)) throw Error('Ожидается +, − или xor')
    value = bits()
    take('; end if ; end if ; end process ; end architecture ;')
  } else {
    take('module')
    if (!/^[a-zA-Z_]\w*$/.test(tokens[at++] ?? '')) throw Error('Задайте имя модуля')
    take(
      '( input clk , input rst , input en , output reg [ 3 : 0 ] q ) ; always @ ( posedge clk ) begin if ( rst ) q <=',
    )
    reset = literal()
    take('; else if (')
    low = tokens[at] === '!'
    if (low) take('!')
    take('en ) q <= q')
    op = tokens[at++]
    if (!['+', '-', '^'].includes(op)) throw Error('Доступные операции с q — +, − и ^')
    value = literal()
    take('; end endmodule')
  }
  if (at !== tokens.length) throw Error('Дополнительные модули не поддерживаются')

  const gates: Module['gates'] = []
  function add(kind: Module['gates'][number][0], a: number, b = a) {
    return 5 + gates.push([kind, a, b])
  }
  const inv = (wire: number) => add('inverter', wire)
  const run = inv(0),
    off = inv(1)
  const step = op === '-' ? -value & 15 : value
  let carry: number | undefined
  const d = [2, 3, 4, 5].map((q, i) => {
    const one = (step >> i) & 1
    let bit = one ? inv(q) : q
    if (carry !== undefined) bit = add('xor', bit, carry)
    if (op !== '^' && i < 3) {
      // Majority(q, constant, carry) reduces to OR or AND.
      if (carry !== undefined) carry = add(one ? 'or' : 'and', q, carry)
      else if (one) carry = q
    }
    const next = add('or', add('and', low ? off : 1, bit), add('and', low ? 1 : off, q))
    return reset & (1 << i) ? add('or', 0, next) : add('and', run, next)
  })
  return {
    source,
    synthesis: vhdl ? 'polden-vhdl-1' : 'polden-verilog-1',
    gates,
    d,
    ...(origin ? { origin } : {}),
  }
}

export function hdlLines(
  module: Module,
  id: string,
  index: number,
  pins: string[],
  state?: Record<string, number>,
) {
  const prefix = 'hdl' + index + 'x'
  const wires = pins.slice(1)
  const lines: string[] = []
  const delay = 'rise_delay=1p fall_delay=1p'
  const models = new Set<string>()
  for (const [kind, a, b] of module.gates) {
    const model = prefix + kind
    if (!models.has(model)) {
      lines.push('.model ' + model + ' d_' + kind + '(' + delay + ')')
      models.add(model)
    }
    const node = prefix + wires.length
    const arg = kind === 'inverter' ? wires[a] : '[' + wires[a] + ' ' + wires[b] + ']'
    lines.push('A' + node + ' ' + arg + ' ' + node + ' ' + model)
    wires.push(node)
  }
  module.d.forEach((wire, i) => {
    const model = prefix + 'ff' + i
    const initial = state?.[id + '.q' + i] ?? 0
    if (![0, 1].includes(initial)) throw Error('Неопределённый уровень ' + id + '.q' + i)
    lines.push(
      '.model ' + model + ' d_dff(ic=' + initial + ' clk_delay=1p ' + delay + ')',
      'A' + model + ' ' + wires[wire] + ' ' + pins[0] + ' NULL NULL ' + pins[3 + i] + ' NULL ' + model,
    )
  })
  return lines
}
