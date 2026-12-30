"""Read the exported divider with KiCad 9's own parser and return a changed board."""
import json
from pathlib import Path
import sys

import pcbnew as k


def nm(value):
    return round(value * 1_000_000)


def point(p):
    return p.x, p.y


def segment(net, layer, width, a, b):
    return net, layer, width, *sorted((a, b))


def verify(path, source):
    board = k.LoadBoard(str(path))
    assert board.GetDesignSettings().GetBoardThickness() == nm(source['mechanics']['thickness'])
    drawings = list(board.GetDrawings())
    assert len(drawings) == 2 and all(d.GetLayer() == k.Edge_Cuts for d in drawings)
    rect = next(d for d in drawings if d.GetShape() == k.SHAPE_T_RECT)
    circle = next(d for d in drawings if d.GetShape() == k.SHAPE_T_CIRCLE)
    assert point(rect.GetStart()) == (0, 0)
    assert point(rect.GetEnd()) == (nm(source['width']), nm(source['height']))
    hole = source['mechanics']['holes'][0]
    assert point(circle.GetCenter()) == (nm(hole['x']), nm(hole['y']))
    assert circle.GetRadius() == nm(hole['diameter'] / 2)
    nets = {i: (n['names'] or [f'POLDEN_{i}'])[0] for i, n in enumerate(source['nets'], 1)}
    pads = {}
    for component in source['parts']:
        for pin in component['pins']:
            pos = next(p for p in component['layout'] if p['pad'] == pin['pad'])
            pads[component['ref'], pin['pad']] = (
                nets[pin['net']], (nm(component['x'] + pos['x']), nm(component['y'] + pos['y']))
            )
    assert len(board.GetFootprints()) == len(source['parts'])
    actual = {}
    for pad in board.GetPads():
        key = pad.GetParentFootprint().GetReference(), pad.GetPadName()
        assert key not in actual
        assert point(pad.GetSize()) == (nm(source['rules']['diameter']),) * 2
        assert point(pad.GetDrillSize()) == (nm(source['rules']['drill']),) * 2
        actual[key] = pad.GetNetname(), point(pad.GetPosition())
    assert actual == pads
    segments = []
    for track in source['tracks']:
        (net, a), (other, b) = (pads[t['ref'], t['pad']] for t in (track['from'], track['to']))
        assert net == other
        points = [a, *((nm(p['x']), nm(p['y'])) for p in track['bends']), b]
        for start, end in zip(points, points[1:]):
            segments.append(segment(net, track['layer'], nm(track['width']), start, end))
    assert sorted(segments) == sorted(
        segment(t.GetNetname(), t.GetLayerName(), t.GetWidth(), point(t.GetStart()), point(t.GetEnd()))
        for t in board.GetTracks()
    )
    return board


if __name__ == '__main__':
    data = json.loads(Path('sim/tests/pcb/divider.ppcb').read_text())
    layout = verify(sys.argv[1], data)
    # Change an actual bend, then re-read the new file with the same independent checks.
    for track in layout.GetTracks():
        if point(track.GetStart()) == (nm(85), nm(60)):
            track.SetStart(k.VECTOR2I(nm(88), nm(60)))
        if point(track.GetEnd()) == (nm(85), nm(60)):
            track.SetEnd(k.VECTOR2I(nm(88), nm(60)))
    k.SaveBoard(sys.argv[2], layout)
    data['tracks'][1]['bends'][1]['x'] = 88
    verify(sys.argv[2], data)
    print(k.GetBuildVersion(), 'outline, hole, 6 pads, 3 nets, 8 segments before and after the edit')
