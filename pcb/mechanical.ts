import { checkBoard, type Board, type Mechanics } from './board'

export function geometry(board: Board): Mechanics {
  return board.format === 'polden.pcb/2' ? board.mechanics : { thickness: 1.6, holes: [], connectors: [] }
}

// Top is the component side, z=0. Convert the sheet's downward Y to the CAD plane once.
export function housingModel(data: Board) {
  const board = checkBoard(data)
  const { thickness, holes, connectors } = geometry(board)
  const features: object[] = [],
    hidden_features: string[] = []
  const overrides: Record<string, { name: string; color: number[] }> = {}
  function block(
    name: string,
    x: number,
    y: number,
    width: number,
    depth: number,
    height: number,
    base = false,
  ) {
    const sketch = 'F' + (features.length + 1),
      id = 'F' + (features.length + 2)
    const points: Record<string, number[]> = {
      p1: [x, y],
      p2: [x + width, y],
      p3: [x + width, y + depth],
      p4: [x, y + depth],
    }
    const entities: Record<string, object> = {}
    for (let i = 0; i < 4; i++)
      entities['l' + (5 + i)] = {
        type: 'line',
        p1: 'p' + (1 + i),
        p2: 'p' + (1 + ((i + 1) % 4)),
        construction: false,
      }
    let area = width * depth,
      mx = (x + width / 2) * area,
      my = (y + depth / 2) * area
    if (base)
      holes.forEach((h, i) => {
        const key = 'p' + (9 + i * 2),
          r = h.diameter / 2,
          disk = Math.PI * r * r
        points[key] = [h.x, board.height - h.y]
        entities['c' + (10 + i * 2)] = { type: 'circle', c: key, r, construction: false }
        area -= disk
        mx -= disk * h.x
        my -= disk * (board.height - h.y)
      })
    features.push({
      id: sketch,
      type: 'sketch',
      name: 'Контур · ' + name,
      suppressed: false,
      params: { plane: { kind: 'std', name: 'Top' }, sketch: { points, entities, constraints: [] } },
    })
    hidden_features.push(sketch)
    const count = base ? holes.length : 0
    const region = { sketch, c: [mx / area, my / area, 0], area, loops: 1 + count, edges: 4 + count }
    features.push({
      id,
      type: 'extrude',
      name,
      suppressed: false,
      params: {
        creation: 'solid',
        regions: [region],
        faces: [],
        curves: [],
        end: 'blind',
        depth: height,
        op: 'new',
        flip: base,
        scope: [],
      },
    })
    overrides[id + ':p1'] = { name, color: base ? [0.08, 0.44, 0.28] : [0.86, 0.55, 0.13] }
  }
  block('Плата', 0, 0, board.width, board.height, thickness, true)
  for (const c of connectors)
    block(c.name, c.x - c.width / 2, board.height - c.y - c.depth / 2, c.width, c.depth, c.height)
  return {
    format: 'freeshape',
    version: 2,
    name: board.title,
    units: 'mm',
    features,
    hidden_features,
    overrides,
  }
}
