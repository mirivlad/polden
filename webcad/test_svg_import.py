import math

import pytest

from freeshape import kernel as K
from freeshape.sketch import Sketch
from freeshape.svg_import import import_svg


def load_svg(tmp_path, source, **options):
    path = tmp_path / "contours.svg"
    path.write_text(source)
    sketch = Sketch()
    count = import_svg(sketch, path, **options)
    assert sketch.solve()
    return sketch, count


def areas(sketch):
    return sorted(K.face_info(region)["area"] for region in K.sketch_regions(K.std_plane("Top"), sketch.curves()))


def test_svg_physical_size_offset_and_local_symbol(tmp_path):
    sketch, count = load_svg(tmp_path, '''<svg xmlns="http://www.w3.org/2000/svg"
        width="4CM" height="30mm" viewBox="10 20 80 60" transform="none">
      <defs><symbol id="profile" viewBox="0 0 60 40">
        <rect width="100%" height="100%" />
        <circle cx="50%" cy="50%" r="10" />
      </symbol></defs>
      <g transform="translate(10 20)"><use href="#profile" x="10" y="10" width="60" height="40" /></g>
    </svg>''')
    assert count == 5
    assert any(p == pytest.approx((5, -5)) for p in sketch.points.values())
    assert areas(sketch) == pytest.approx([25 * math.pi, 600 - 25 * math.pi])


def test_svg_arc_stays_exact_under_anisotropic_scale_and_y_flip(tmp_path):
    sketch, count = load_svg(tmp_path, '''<svg width="30mm" height="10mm" viewBox="0 0 30 10">
      <g transform="translate(2 5) scale(2 1)">
        <path d="M0 0 A5 5 0 0 1 10 0 a5 5 0 0 1 -10 0 Z"/>
      </g>
    </svg>''')
    assert count == 2
    assert {e["type"] for e in sketch.entities.values()} == {"ellipse_arc"}
    assert areas(sketch) == pytest.approx([50 * math.pi], abs=1e-5)


def test_svg_curves_keep_their_control_points_and_construction_state(tmp_path):
    sketch, count = load_svg(tmp_path, '''<svg width="20mm" height="20mm" viewBox="0 0 20 20">
      <path d="M0 0 Q1 4 5 5 C6 6 8 8 10 10 Z"/>
    </svg>''', construction=True)
    assert count == 3
    curves = [e for e in sketch.entities.values() if e["type"] == "spline"]
    assert [len(e["pts"]) for e in curves] == [3, 4]
    assert all(e["poles"] for e in curves)
    assert curves[0]["pts"][-1] == curves[1]["pts"][0]
    assert sketch.points[curves[0]["pts"][1]] == pytest.approx((1, -4))
    assert all(e["construction"] for e in sketch.entities.values())
    assert areas(sketch) == []
