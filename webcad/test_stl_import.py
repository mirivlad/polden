import pytest
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.gp import gp_Pnt

from freeshape import kernel as K


def box(x, y, z, size):
    return BRepPrimAPI_MakeBox(gp_Pnt(x, y, z), size, size, size).Shape()


def test_binary_stl_preserves_independent_parts_and_nested_cavities(tmp_path):
    path = tmp_path / "model.stl"
    shell = K.cut(box(0, 0, 0, 10), box(2, 2, 2, 6), check=True)
    core = box(4, 4, 4, 2)
    outside = box(20, 0, 0, 5)
    K.export_stl([shell, core, outside], path)

    parts = K.import_stl(path)
    assert len(parts) == 3
    assert sorted(K.volume(s) for s in parts) == pytest.approx([8, 125, 784])
    inner = max(parts, key=K.volume)
    assert len(K.faces(inner)) == 12
    assert K.material_at(inner, (1, 1, 1))
    assert not K.material_at(inner, (5, 5, 5))
    assert K.bbox(inner)[1] - K.bbox(inner)[0] == pytest.approx((10, 10, 10), abs=1e-5)


def test_ascii_stl_open_mesh_is_an_editable_surface(tmp_path):
    path = tmp_path / "surface.stl"
    path.write_text('''solid square
      facet normal 0 0 1
        outer loop
          vertex 0 0 0
          vertex 10 0 0
          vertex 0 10 0
        endloop
      endfacet
      facet normal 0 0 1
        outer loop
          vertex 10 0 0
          vertex 10 10 0
          vertex 0 10 0
        endloop
      endfacet
    endsolid square
''')
    surface, = K.import_stl(path)
    assert K.solids(surface) == []
    face, = K.faces(surface)
    assert K.face_info(face)["area"] == pytest.approx(100)
    prism = K.extrude([face], (0, 0, 1), 2)
    assert K.volume(prism) == pytest.approx(200)


def test_malformed_stl_is_rejected(tmp_path):
    path = tmp_path / "broken.stl"
    path.write_text("Not an STL")
    with pytest.raises(K.KernelError, match="Could not read STL"):
        K.import_stl(path)
