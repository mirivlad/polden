import pytest
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.gp import gp_Pnt
from OCP.TopoDS import TopoDS_Shape

from freeshape import kernel as K, stdparts
from freeshape.features import DEFAULT_COLOR, Part
from freeshape.print_check import check


def box(name, x):
    return Part(name, name, BRepPrimAPI_MakeBox(gp_Pnt(x, 0, 0), 10, 10, 10).Shape(), DEFAULT_COLOR)


def test_print_check_reports_open_invalid_and_overlapping_parts():
    original, overlapping, adjacent = box("Base", 0), box("Overlap", 5), box("Touches", 15)
    surface = Part("face", "Open face", K.faces(original.shape)[0], DEFAULT_COLOR)
    broken = Part("broken", "Broken", TopoDS_Shape(), DEFAULT_COLOR)
    report = check([original, overlapping, adjacent, surface, broken])
    assert report["parts"][0]["dimensions"] == pytest.approx((10, 10, 10))
    assert not report["parts"][0]["defects"]
    assert report["parts"][3]["defects"] == ["open"]
    assert report["parts"][3]["edge_count"] == 4
    assert len(report["parts"][3]["edges"]) == 24
    assert report["parts"][4]["defects"] == ["invalid"]
    assert report["unchecked"] == []
    overlap, = report["overlaps"]
    assert overlap["parts"] == ["Base", "Overlap"]
    assert overlap["ids"] == ["Base", "Overlap"]
    assert len(overlap["triangles"]) == 36
    assert min(overlap["vertices"][::3]) == 5
    assert max(overlap["vertices"][::3]) == 10
    assert overlap["volume"] == pytest.approx(500)


def test_print_check_keeps_failed_interference_and_mesh_checks_visible(monkeypatch):
    def failure(*args, **kwargs):
        raise K.KernelError("Failed")

    monkeypatch.setattr(K, "common", failure)
    monkeypatch.setattr("freeshape.print_check.mesh_for_3mf", failure)
    report = check([box("Base", 0), box("Other", 5)])
    assert [part["defects"] for part in report["parts"]] == [["mesh"], ["mesh"]]
    assert report["overlaps"] == []
    assert report["unchecked"] == [["Base", "Other"]]


def test_print_check_reports_precise_threaded_screw_length():
    screw = stdparts.build_threaded({"family": "iso4017", "size": "M3", "length": 6})
    result, = check([Part("screw", "Screw", screw, DEFAULT_COLOR)])["parts"]
    assert result["dimensions"][2] == pytest.approx(8, abs=1e-5)
    assert not result["defects"]


def test_print_check_includes_hidden_export_geometry_without_changing_document():
    from webcad import bridge

    bridge.call({"op": "new"})
    with pytest.raises(ValueError, match="Нет деталей"):
        bridge.call({"op": "print_check"})
    bridge.call({"op": "demo"})
    part, = bridge.doc.state.parts
    bridge.doc.hidden_parts.add(part)
    before = bridge.doc.to_json()
    row, = bridge.call({"op": "print_check"})["parts"]
    assert row["id"] == part and row["hidden"]
    assert row["dimensions"] == pytest.approx((40, 30, 10))
    assert not row["defects"]
    assert bridge.doc.to_json() == before
    bridge.doc.errors["F1"] = "Broken"
    with pytest.raises(ValueError, match="перестроения"):
        bridge.call({"op": "print_check"})
