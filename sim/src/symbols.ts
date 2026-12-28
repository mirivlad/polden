import { type Part, type Section } from '../../components/part'
import type { Component } from './project'
import { rotate } from './parts'
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export function extent(s: Section) {
  const pts = [
    ...s.pins,
    ...s.graphics,
    ...s.graphics.flatMap((g) => (g.type === 'text' ? [] : [{ x: g.x2, y: g.y2 }])),
  ]
  const xs = pts.map((p) => p.x),
    ys = pts.map((p) => p.y)
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
}
export function sectionBoxes(c: Component) {
  return c.part!.sections.map((s, i) => {
    const b = extent(s),
      o = c.offsets![i]
    const start = rotate({ x: o.x + b.left, y: o.y + b.top - 24 }, c.turn)
    const end = rotate({ x: o.x + b.right, y: o.y + b.bottom }, c.turn)
    return {
      left: c.x + Math.min(start.x, end.x) + 8,
      right: c.x + Math.max(start.x, end.x) - 8,
      top: c.y + Math.min(start.y, end.y),
      bottom: c.y + Math.max(start.y, end.y),
    }
  })
}
export function symbol(p: Part, s: Section) {
  const graphics = s.graphics
    .map((g) => {
      if (g.type === 'text')
        return (
          '<text text-anchor="middle" x="' + g.x + '" y="' + (g.y + 4) + '">' + escape(g.text) + '</text>'
        )
      const dx = g.x2 - g.x,
        dy = g.y2 - g.y
      if (g.type === 'line')
        return '<path d="M' + g.x + ' ' + g.y + 'l' + dx + ' ' + dy + '" stroke="currentColor"/>'
      if (g.type === 'circle')
        return '<circle class="chip" cx="' + g.x + '" cy="' + g.y + '" r="' + Math.hypot(dx, dy) + '"/>'
      return (
        '<rect class="chip" x="' +
        Math.min(g.x, g.x2) +
        '" y="' +
        Math.min(g.y, g.y2) +
        '" width="' +
        Math.abs(dx) +
        '" height="' +
        Math.abs(dy) +
        '"/>'
      )
    })
    .join('')
  return (
    graphics +
    s.pins
      .map(({ number, x, y }) => {
        const pin = p.package.pins.find((q) => q.number === number)!
        const d = x > 0 ? -1 : 1
        return (
          '<path d="M' +
          x +
          ' ' +
          y +
          'h' +
          d * 20 +
          '" stroke="currentColor"/><circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="3" fill="currentColor"/><text class="chip-pin" x="' +
          (x + d * 25) +
          '" y="' +
          (y + 4) +
          '" text-anchor="' +
          (d < 0 ? 'end' : 'start') +
          '">' +
          number +
          ' ' +
          escape(pin.label) +
          '</text>'
        )
      })
      .join('')
  )
}
export function partSvg(c: Component, selected: boolean) {
  const p = c.part!
  return p.sections
    .map((s, i) => {
      const pos = rotate(c.offsets![i], c.turn)
      const name = escape(c.id + (p.sections.length > 1 ? '.' + s.name : '') + ' · ' + p.marking)
      return (
        '<g data-id="' +
        c.id +
        '" data-unit="' +
        i +
        '" class="component ' +
        (selected ? 'selected' : '') +
        '" transform="translate(' +
        (c.x + pos.x) +
        ' ' +
        (c.y + pos.y) +
        ') rotate(' +
        90 * c.turn +
        ')"><text class="name" y="' +
        (extent(s).top - 10) +
        '" text-anchor="middle">' +
        name +
        '</text>' +
        symbol(p, s) +
        (c.model === 'ZCPU' && i === 0 ? '<text data-pc text-anchor="middle" y="24"></text>' : '') +
        '</g>'
      )
    })
    .join('')
}
