"""Use KiCad itself to open, verify and re-save the boards from the UI."""
from pathlib import Path
import json
import sys

import pcbnew as k

def point(p):
    return round(p.x / 1e6, 5), round(p.y / 1e6, 5)

def track(a, b, layer, width):
    return sorted([a, b]), layer, round(width, 5)

for file in sys.argv[1:]:
    path = Path(file)
    board = k.LoadBoard(str(path))
    original = json.loads(path.with_suffix('.ppcb').read_text())
    actual = {}
    pads = {}
    print(path.name, k.GetBuildVersion(), len(board.GetFootprints()), 'footprints')
    for fp in board.GetFootprints():
        ref = fp.GetReference()
        layers = [i.GetLayer() for i in fp.GraphicalItems()]
        assert k.F_Fab in layers and k.F_SilkS in layers
        print(ref, fp.GetFPIDAsString(), layers.count(k.F_Fab), 'fab', layers.count(k.F_SilkS), 'silk')
        for pad in fp.Pads():
            actual[ref, pad.GetPadName()] = point(pad.GetPosition()), pad.GetNetname()
    for part in original['parts']:
        for pin in part['pins']:
            pos = next(p for p in part['layout'] if p['pad'] == pin['pad'])
            n = pin['net']
            net = (original['nets'][n - 1]['names'] or ['POLDEN_' + str(n)])[0]
            xy = round(part['x'] + pos['x'], 5), round(part['y'] + pos['y'], 5)
            pads[part['ref'], pin['pad']] = xy, net
    assert pads == actual
    expected = []
    for t in original['tracks']:
        def terminal(key):
            return pads[t[key]['ref'], t[key]['pad']]
        a, b = terminal('from'), terminal('to')
        assert a[1] == b[1]
        points = [a[0], *((round(p['x'], 5), round(p['y'], 5)) for p in t['bends']), b[0]]
        for x, y in zip(points, points[1:]):
            expected.append((a[1], track(x, y, t['layer'], t['width'])))
    copper = [(t.GetNetname(), track(point(t.GetStart()), point(t.GetEnd()), t.GetLayerName(),
                                      t.GetWidth() / 1e6)) for t in board.GetTracks()]
    assert sorted(expected) == sorted(copper)
    print(len(pads), 'pads', len(copper), 'segments match')
    k.SaveBoard(str(path.with_suffix('.returned.kicad_pcb')), board)
