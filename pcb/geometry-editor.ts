import type { Board } from './board'
import { checkBoard } from './board'
import { routed, type Point } from './copper'
import { snap } from './viewport'

const el = (id: string) => document.getElementById(id)!
const shape = (points: Point[]) => points.map((p) => p.x + ',' + p.y).join(' ')
export function dimensions(board: Board, width: number, height: number) {
  if (!('outline' in board) || (width === board.width && height === board.height)) return { width, height }
  return {
    width,
    height,
    outline: board.outline.map((p) => ({
      x: +((p.x * width) / board.width).toFixed(6),
      y: +((p.y * height) / board.height).toFixed(6),
    })),
  }
}

export function geometryEditor(
  current: () => Board,
  replace: (b: Board) => void,
  redraw: () => void,
  svg: (tag: string, attrs: Record<string, string | number>) => SVGElement,
) {
  const hints: Record<string, string> = {
    outline:
      'Щёлкайте в углах контура. Enter или первая вершина — замкнуть, Backspace — назад, Esc — отменить.',
    hole: 'Щёлкните в центре отверстия. Диаметр можно уточнить справа.',
    port: 'Щёлкните в центре разъёма. Тяните за угол, чтобы изменить габарит.',
  }
  let tool = '',
    vertices: Point[] = []
  function reset() {
    tool = ''
    vertices = []
  }
  function apply(next: Board) {
    try {
      const valid = checkBoard(next)
      reset()
      replace(valid)
    } catch (e) {
      redraw()
      el('route-info').textContent = (e as Error).message
    }
  }
  function finish() {
    if (vertices.length < 3) {
      el('route-info').textContent = 'Нужно не менее трёх вершин'
      return
    }
    apply({ ...routed(current()), format: 'polden.pcb/4', outline: vertices })
  }
  function rectangle() {
    const b = routed(current())
    if ('outline' in b) {
      const { outline, ...rest } = b
      apply({ ...rest, format: 'polden.pcb/3' })
    }
  }
  for (const key of Object.keys(hints))
    el('draw-' + key).onclick = () => {
      el('pointer').click()
      tool = key
      el('mechanics').setAttribute('open', '')
      redraw()
    }
  el('rectangle').onclick = rectangle
  el('finish').onclick = finish
  document.addEventListener('keydown', (e) => {
    if (!tool || document.querySelector('dialog[open]')) return
    if (e.key === 'Escape') {
      reset()
      redraw()
    } else if (tool === 'outline' && !(e.target instanceof HTMLInputElement)) {
      if (e.key === 'Enter') {
        e.preventDefault()
        finish()
      }
      if (e.key === 'Backspace') {
        e.preventDefault()
        vertices.pop()
        redraw()
      }
    }
  })
  function paint() {
    const b = routed(current())
    el('finish').hidden = tool !== 'outline'
    el('rectangle').hidden = !('outline' in b)
    for (const key of Object.keys(hints)) el('draw-' + key).setAttribute('aria-pressed', String(tool === key))
    if (tool) {
      el('route-info').textContent = hints[tool]
      el('tool').textContent = el('draw-' + tool).textContent
      el('pointer').setAttribute('aria-pressed', 'false')
    }
    const handle = (p: Point, kind: string, i = 0) =>
      svg('circle', {
        cx: p.x,
        cy: p.y,
        r: 0.95,
        stroke: '#1b4754',
        'stroke-width': 0.24,
        fill: '#f7f9ff',
        'data-handle': kind,
        'data-index': i,
      })
    if (tool === 'outline') {
      svg('polyline', { points: shape(vertices), stroke: '#ffe26c', 'stroke-width': 0.45, fill: 'none' })
      vertices.forEach((v, i) => handle(v, 'new', i))
    } else if (!tool) {
      if ('outline' in b) b.outline.forEach((v, i) => handle(v, 'vertex', i))
      const offset = 'outline' in b ? 2 : 0
      handle({ x: b.width + offset, y: b.height + offset }, 'size').setAttribute('fill', '#ffcc67')
      b.mechanics.connectors.forEach((c, i) =>
        handle({ x: c.x + c.width / 2, y: c.y + c.depth / 2 }, 'corner', i),
      )
    }
    svg('text', {
      x: b.width / 2,
      y: -1.6,
      'text-anchor': 'middle',
      'font-size': 2.3,
      fill: '#3c5965',
    }).textContent = b.width + ' мм'
    svg('text', {
      transform: 'translate(-1.5 ' + b.height / 2 + ') rotate(-90)',
      'text-anchor': 'middle',
      'font-size': 2.3,
      fill: '#3c5965',
    }).textContent = b.height + ' мм'
  }
  function begin(start: Point, e: PointerEvent) {
    const target = (e.target as SVGElement).dataset
    const kind = target.handle
    const i = Number(target.index)
    if (tool) {
      const b = structuredClone(routed(current()))
      const p = snap(start, e)
      if (tool === 'outline') {
        if (kind === 'new' && !i) finish()
        else {
          vertices.push(p)
          redraw()
        }
      } else if (tool === 'hole') {
        b.mechanics.holes.push({ ...p, diameter: 3.2 })
        apply(b)
      } else {
        let n = 1
        while (b.mechanics.connectors.some((c) => c.name === 'XP' + n)) n++
        b.mechanics.connectors.push({ ...p, name: 'XP' + n, width: 12, depth: 10, height: 10 })
        apply(b)
      }
      return { move() {}, end() {} }
    }
    if (!kind) return
    const b = structuredClone(routed(current()))
    const holes = b.mechanics.holes,
      c = b.mechanics.connectors[i]
    const from =
      kind === 'hole' ? holes[i] : kind === 'port' ? c : kind === 'size' ? { x: b.width, y: b.height } : start
    const ghost = svg('polygon', {
      fill: '#6dd6c7',
      'fill-opacity': 0.35,
      stroke: '#e9fff0',
      'stroke-width': 0.4,
      'stroke-dasharray': '1 0.6',
    })
    const rect = (x: number, y: number, w: number, h: number) =>
      ghost.setAttribute(
        'points',
        shape([
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ]),
      )
    return {
      move(point: Point, event: PointerEvent) {
        const p = snap({ x: from.x + point.x - start.x, y: from.y + point.y - start.y }, event)
        if (kind === 'vertex' && 'outline' in b) {
          b.outline[i] = p
          ghost.setAttribute('points', shape(b.outline))
        } else if (kind === 'size') {
          Object.assign(b, dimensions(current(), p.x, p.y))
          rect(0, 0, p.x, p.y)
        } else if (kind === 'hole') {
          const d = holes[i].diameter
          holes[i] = { ...holes[i], ...p }
          rect(p.x - d / 2, p.y - d / 2, d, d)
        } else if (kind === 'port' || kind === 'corner') {
          if (kind === 'port') b.mechanics.connectors[i] = { ...c, ...p }
          else {
            c.width = 2 * Math.abs(p.x - c.x)
            c.depth = 2 * Math.abs(p.y - c.y)
          }
          const port = b.mechanics.connectors[i]
          rect(port.x - port.width / 2, port.y - port.depth / 2, port.width, port.depth)
        }
      },
      end(commit: boolean) {
        if (commit) apply(b)
        else redraw()
      },
    }
  }
  return { paint, begin, reset, active: () => !!tool }
}
