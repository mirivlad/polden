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
    assert report["parts"][4]["defects"] == ["invalid"]
    assert report["unchecked"] == []
    overlap, = report["overlaps"]
    assert overlap["parts"] == ["Base", "Overlap"]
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
