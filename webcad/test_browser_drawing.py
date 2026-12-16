"""Linked drawing views, rebuilt dimensions and verified PDF/DXF exports."""
import base64
import json
import re
from pathlib import Path

import pytest

from webcad import bridge

HINGE = Path(__file__).resolve().parents[1] / "examples" / "hinge_parts.fshape"
PT_PER_MM = 72.0 / 25.4


def open_hinge():
    bridge.call({"op": "open", "content": HINGE.read_text()})


def preview():
    reply = json.loads(bridge.dispatch('{"op":"drawing"}'))
    assert "error" not in reply, reply.get("detail")
    return reply["result"]


def action(**request):
    reply = json.loads(bridge.dispatch(json.dumps({"op": "drawing", **request})))
    assert "error" not in reply, reply.get("detail")
    return reply["result"]


def export(fmt):
    result = action(action="export", format=fmt)
    assert result["name"] == "drawing." + fmt
    assert result["mime"] == ("application/pdf" if fmt == "pdf" else "application/dxf")
    data = base64.b64decode(result["file"])
    assert data
    return data


def v1_depth_edge(sheet):
    """A visible vertical front-view edge of the plate whose length follows the 10->14 mm depth edit."""
    lines = [it for it in sheet["items"] if it[0] == "line" and it[1] == "VISIBLE" and it[2] == "V1"]
    edge = next(it for it in lines if abs(it[3][0] - it[4][0]) < 1e-6 and abs(abs(it[4][1] - it[3][1]) - 5.0) < 1e-6)
    return [(edge[3][0] + edge[4][0]) / 2, (edge[3][1] + edge[4][1]) / 2]


def test_a4_views_follow_depth_without_modifying_history():
    open_hinge()
    for depth in (10, 14):
        if depth != 10:
            bridge.call({"op": "depth", "id": "F2", "value": depth})
        before = bridge.call({"op": "save"})["file"]
        sheet = preview()
        assert sheet["size"] == [297, 210]
        assert sheet["format"] == "A4"
        assert sheet["scale"] == "1:2"
        assert sheet["styles"]["HIDDEN"][1]
        edges = [it for it in sheet["items"] if it[1] == "VISIBLE"]
        assert len({it[2] for it in edges}) == 4
        front = edges[0][2]
        lines = [(it[3], it[4]) for it in edges if it[2] == front and it[0] == "line"]
        assert any(a[0] == b[0] and abs(a[1] - b[1]) == pytest.approx(depth / 2) for a, b in lines)
        assert bridge.call({"op": "save"})["file"] == before


def test_linked_views_and_dimensions_rebuild_after_model_edit():
    open_hinge()
    sheet = preview()
    views = {view["id"]: view for view in sheet["views"]}
    assert len(views) == 4
    assert [(view["type"], view["parent"]) for view in sheet["views"]] == [
        ("base", None), ("projected", "V1"), ("projected", "V1"), ("iso", None)]
    assert all(view["box"][0] >= 10 and view["box"][1] >= 10 and view["box"][2] <= 287 and
               view["box"][3] <= 200 for view in sheet["views"])
    # project a further linked view from the front view, lined up horizontally with it
    added = action(action="projected", parent="V1", at=[145.0, 160.0])
    assert len(added["views"]) == 5
    projected = added["views"][-1]
    assert projected["type"] == "projected" and projected["parent"] == "V1"
    front_box, side_box = views["V1"]["box"], projected["box"]
    assert (side_box[1] + side_box[3]) / 2 == pytest.approx((front_box[1] + front_box[3]) / 2)
    assert side_box[0] < 145.0 < side_box[2]
    # dimension the plate depth edge: 10 mm now, 14 mm after the source feature changes
    edge = v1_depth_edge(added)
    dimension = action(action="dimension", at=edge, tolerance=2.0, offset=8.0)
    assert len(dimension["annotations"]) == 1
    annot = dimension["annotations"][0]
    assert annot["type"] == "lin" and annot["value"] == pytest.approx(10.0)
    assert annot["text"] == "10" and annot["lost"] is False
    before_lines = [it for it in added["items"] if it[0] == "line" and it[1] == "VISIBLE" and it[2] == "V1"]
    bridge.call({"op": "depth", "id": "F2", "value": 14})
    rebuilt = preview()
    assert len(rebuilt["views"]) == 5 and rebuilt["views"][-1]["parent"] == "V1"
    assert rebuilt["annotations"][0]["text"] == "14"
    assert rebuilt["annotations"][0]["value"] == pytest.approx(14.0)
    assert rebuilt["annotations"][0]["lost"] is False
    after_lines = [it for it in rebuilt["items"] if it[0] == "line" and it[1] == "VISIBLE" and it[2] == "V1"]
    assert len(after_lines) == len(before_lines)
    assert any(abs(abs(it[4][1] - it[3][1]) - 7.0) < 1e-5 for it in after_lines
               if abs(it[4][0] - it[3][0]) < 1e-6)
    assert any(abs(abs(it[4][1] - it[3][1]) - 5.0) < 1e-5 for it in before_lines
               if abs(it[4][0] - it[3][0]) < 1e-6)
    # undo/redo and reset keep the sheet editable without touching the saved model
    saved = bridge.call({"op": "save"})["file"]
    undone = action(action="undo")
    assert len(undone["annotations"]) == 0 and len(undone["views"]) == 5 and undone["redo"]
    redone = action(action="redo")
    assert redone["annotations"][0]["text"] == "14"
    reset = action(action="reset")
    assert len(reset["views"]) == 4 and reset["annotations"] == []
    model = json.loads(saved)
    assert "_brep" not in model.pop("drawing")
    assert json.loads(bridge.call({"op": "save"})["file"]) == model
    restored = action(action="undo")
    assert restored["views"] == rebuilt["views"]
    assert restored["annotations"] == rebuilt["annotations"]
    assert action(action="redo")["annotations"] == []


def test_drawing_survives_file_reopen_and_bad_links_do_not_replace_it():
    open_hinge()
    sheet = action(action="projected", parent="V1", at=[145, 160])
    action(action="dimension", at=v1_depth_edge(sheet), tolerance=2)
    saved = bridge.call({"op": "save"})["file"]
    bridge.call({"op": "new"})
    bridge.call({"op": "open", "content": saved})
    assert json.loads(bridge.call({"op": "save"})["file"]) == json.loads(saved)
    assert preview()["annotations"][0]["text"] == "10"
    bad = json.loads(saved)
    bad["drawing"]["views"][-1]["parent"] = "missing"
    with pytest.raises(ValueError):
        bridge.call({"op": "open", "content": json.dumps(bad)})
    bridge.call({"op": "depth", "id": "F2", "value": 14})
    rebuilt = preview()
    assert len(rebuilt["views"]) == 5 and rebuilt["views"][-1]["parent"] == "V1"
    assert rebuilt["annotations"][0]["text"] == "14" and not rebuilt["annotations"][0]["lost"]


def test_isometric_edge_uses_true_length_on_sheet_and_in_dxf(tmp_path):
    import ezdxf

    bridge.call({"op": "demo"})
    edge = next(it for it in preview()["items"] if it[:3] == ["line", "VISIBLE", "V4"]
                and abs(it[3][0] - it[4][0]) < 1e-6)
    at = [edge[3][0], (edge[3][1] + edge[4][1]) / 2]
    assert action(action="dimension", at=at)["annotations"][0]["text"] == "10"
    bridge.call({"op": "depth", "id": "F2", "value": 14})
    assert preview()["annotations"][0]["text"] == "14"
    path = tmp_path / "iso.dxf"
    path.write_bytes(export("dxf"))
    dim, = ezdxf.readfile(path).modelspace().query("DIMENSION")
    assert dim.get_measurement() * dim.override().get("dimlfac") == pytest.approx(14)


def test_pdf_glyphs_have_closed_contours_with_area():
    from freeshape.drawing import _pdf_outlines

    for text in ("14", "Ø8", "Hinge parts"):
        contours = _pdf_outlines(text)
        assert contours
        for points in contours:
            assert points[0] == pytest.approx(points[-1], abs=1e-5)
        assert sum(abs(sum(x*y1 - x1*y for (x, y), (x1, y1) in zip(loop, loop[1:])))
                   for loop in contours) > 10


def test_diameter_dimension_detaches_and_restores_with_feature():
    open_hinge()
    sheet = preview()
    circle = next(it for it in sheet["items"] if it[0] == "circle" and it[1] == "VISIBLE" and it[2] == "V2")
    at = [circle[3][0] + circle[4], circle[3][1]]
    dimension = action(action="dimension", at=at, tolerance=2.0, offset=8.0)
    annot = dimension["annotations"][0]
    assert annot["type"] == "dia" and annot["text"] == "Ø8" and annot["value"] == pytest.approx(8.0)
    bridge.call({"op": "suppress", "id": "F2", "value": True})
    lost = preview()["annotations"][0]
    assert lost["lost"] is True and lost["value"] == pytest.approx(8.0)
    bridge.call({"op": "suppress", "id": "F2", "value": False})
    restored = preview()["annotations"][0]
    assert restored["lost"] is False and restored["text"] == "Ø8"


def test_exports_keep_scale_units_and_view_positions(tmp_path):
    open_hinge()
    sheet = preview()
    action(action="dimension", at=v1_depth_edge(sheet), tolerance=2.0, offset=8.0)
    sheet = preview()
    dxf_bytes = export("dxf")
    dxf_path = tmp_path / "drawing.dxf"
    dxf_path.write_bytes(dxf_bytes)
    ezdxf = pytest.importorskip("ezdxf")
    dxf = ezdxf.readfile(str(dxf_path))
    assert dxf.units == ezdxf.units.MM
    assert dxf.header["$INSUNITS"] == 4
    assert dxf.header["$MEASUREMENT"] == 1
    assert dxf.header["$LUNITS"] == 2
    assert tuple(dxf.header["$LIMMAX"])[:2] == pytest.approx((297.0, 210.0))
    assert dxf.styles.get("Standard").dxf.font == "arial.ttf"
    msp = dxf.modelspace()
    dims = [entity for entity in msp if entity.dxftype() == "DIMENSION"]
    assert len(dims) == 1
    assert float(dims[0].get_measurement()) * dims[0].override().get("dimlfac", 1.0) == pytest.approx(10.0)
    # Every non-dimension line/circle copied at the same paper millimetres and view placement as the sheet.
    doc = bridge.drawing
    dim_owners = {annot["id"] for annot in doc.annots if annot["type"] != "note"}
    expected_lines = sorted((tuple(round(float(c), 5) for c in it[3]),
                             tuple(round(float(c), 5) for c in it[4]))
                            for it in doc.items() if it[0] == "line" and it[1] != "TRIM" and it[2] not in dim_owners)
    actual_lines = sorted(((round(float(entity.dxf.start.x), 5), round(float(entity.dxf.start.y), 5)),
                           (round(float(entity.dxf.end.x), 5), round(float(entity.dxf.end.y), 5)))
                          for entity in msp if entity.dxftype() == "LINE")
    assert actual_lines == expected_lines
    expected_circles = sorted((tuple(round(float(c), 5) for c in it[3]), round(float(it[4]), 5))
                              for it in doc.items() if it[0] == "circle" and it[1] != "TRIM" and it[2] not in dim_owners)
    actual_circles = sorted(((round(float(entity.dxf.center.x), 5), round(float(entity.dxf.center.y), 5)),
                             round(float(entity.dxf.radius), 5))
                            for entity in msp if entity.dxftype() == "CIRCLE")
    assert actual_circles == expected_circles
    assert any(entity.dxftype() == "TEXT" for entity in msp)

    pdf_bytes = export("pdf")
    assert pdf_bytes.startswith(b"%PDF-1.4")
    pdf_path = tmp_path / "drawing.pdf"
    pdf_path.write_bytes(pdf_bytes)
    match = re.search(rb"/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]", pdf_bytes)
    assert match
    assert float(match.group(1)) == pytest.approx(297 * PT_PER_MM, abs=0.01)
    assert float(match.group(2)) == pytest.approx(210 * PT_PER_MM, abs=0.01)
    stream = pdf_bytes.split(b"stream\n", 1)[1].split(b"\nendstream", 1)[0].decode("ascii")
    known = next(it for it in doc.items()
                 if it[0] == "line" and it[1] == "VISIBLE" and it[2] == "V1" and abs(it[4][0] - it[3][0] - 30.0) < 1e-5)
    def number(value):
        text = f"{value * PT_PER_MM:.3f}".rstrip("0").rstrip(".")
        return "0" if text in ("", "-0") else text
    segment = (f"{number(known[3][0])} {number(known[3][1])} m "
               f"{number(known[4][0])} {number(known[4][1])} l")
    assert segment in stream
    # Text is exported as vector outlines, not as a font-dependent PDF text operator.
    assert stream.count("f*\n") > 20 and " Tj" not in stream and stream.count(" c\n") >= 4


def test_no_visible_geometry():
    for op in ("new", "demo"):
        bridge.call({"op": op})
        bridge.doc.hidden_parts.update(bridge.doc.state.parts)
        with pytest.raises(ValueError, match="Нет видимых деталей"):
            bridge.call({"op": "drawing"})
