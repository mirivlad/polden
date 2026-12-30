"""Check the model exported by sim/tests/mechanical.mjs against a simple enclosure."""
import json
import math
import sys
from pathlib import Path

from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.gp import gp_Pnt

from freeshape import kernel as K
from freeshape.document import Document


def box(x, y, z, width, depth, height):
    return BRepPrimAPI_MakeBox(gp_Pnt(x, y, z), width, depth, height).Shape()


def intersection(first, second):
    return K.volume(K.common(first, second))


doc = Document.from_dict(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
assert not doc.errors, doc.errors
parts = {p.name: p.shape for p in doc.state.parts.values()}
board, plug = parts["Плата"], parts["XP1"]
for shape, expected in [(board, (0, 0, -1.6, 120, 80, 0)), (plug, (112, 54, 0, 124, 70, 10))]:
    lo, hi = K.bbox(shape)
    assert all(abs(a - b) < 1e-5 for a, b in zip((*lo, *hi), expected))
assert math.isclose(K.volume(board), (120 * 80 - math.pi * 4 * 1.6**2) * 1.6)
for x in [5, 115]:
    for y in [5, 75]:
        post = K.cylinder((x, y, -4), (0, 0, 1), 1.5, 6)
        assert intersection(board, post) < 1e-6
assert intersection(board, K.cylinder((6, 5, -4), (0, 0, 1), 1.5, 6)) > 1
wall = box(121, -1, -3, 2, 82, 16)
assert intersection(board, wall) < 1e-6
assert math.isclose(intersection(plug, wall), 320)
opening = box(120, 53, -1, 4, 18, 12)
assert intersection(plug, K.cut(wall, opening)) < 1e-6
print("Board 120 × 80 × 1.6, four Ø3 studs and XP1 window fit. Both collision controls detected.")
