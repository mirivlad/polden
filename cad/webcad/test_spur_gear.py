import base64
import io
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import pytest

from freeshape import kernel as K
from webcad import bridge as b
from webcad.test_3mf_export import assert_print_dimensions


def test_spur_gear_preview_round_trip_parameter_and_plane_edit():
    b.call({"op": "new"})
    b.call({"op": "units", "unit": "cm"})
    args = {"kind": "spur_gear", "plane": {"kind": "plane", "name": "Top"}, "name": "A & B",
            "module": "0.2", "teeth": "20", "thickness": "0.8", "bore": "0.8", "pressure_angle": "20"}
    before = b.doc.to_json()
    with pytest.raises(ValueError, match="whole teeth"):
        b.call({"op": "solid_preview", **args, "teeth": "20.5"})
    preview = b.call({"op": "solid_preview", **args})
    assert b.doc.to_json() == before
    result = b.call({"op": "solid", **args})
    assert result["volume"] == pytest.approx(preview["volume"])
    fid = b.doc.features[0]["id"]
    pid, part = next(iter(b.doc.state.parts.items()))
    assert b.doc.feature(fid)["params"]["module"] == 2
    assert part.name == "A & B"
    lo, hi = K.bbox(part.shape)
    assert tuple(hi - lo) == pytest.approx((44, 44, 8), abs=.02)
    assert len(K.solids(part.shape)) == 1 and K.is_valid(part.shape)
    assert not K.material_at(part.shape, (0, 0, 4))
    assert K.material_at(part.shape, (8, 0, 4))
    assert b.call({"op": "undo"})["volume"] == 0
    assert b.call({"op": "redo"})["volume"] == pytest.approx(preview["volume"])

    saved = b.call({"op": "save"})["file"]
    b.call({"op": "open", "content": saved})
    ctx = b.call({"op": "solid_context", "kind": "spur_gear", "id": fid})
    assert ctx["picks"]["plane"] == args["plane"]
    assert ctx["params"]["teeth"] == 20
    edit = {**args, "id": fid, "plane": {"kind": "plane", "name": "Front"}, "teeth": "24", "thickness": "1"}
    b.call({"op": "solid", **edit})
    assert list(b.doc.state.parts) == [pid]
    shape = b.doc.state.parts[pid].shape
    lo, hi = K.bbox(shape)
    assert tuple(hi - lo) == pytest.approx((52, 10, 52), abs=.02)
    assert len(K.solids(shape)) == 1 and K.is_valid(shape)
    reply = b.call({"op": "export", "format": "3mf"})
    with ZipFile(io.BytesIO(base64.b64decode(reply["file"]))) as archive:
        model = ET.fromstring(archive.read("3D/3dmodel.model"))
        assert model.get("unit") == "millimeter"
        assert_print_dimensions(model, b.call({"op": "print_check"}))
        obj, = model.findall("./{*}resources/{*}object")
        assert (obj.get("name"), obj.get("type")) == ("A & B", "model")
