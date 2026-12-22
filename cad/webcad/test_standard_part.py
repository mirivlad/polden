import base64
import io
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import pytest

from freeshape import kernel as K, stdparts
from webcad import bridge as b
from webcad.test_3mf_export import assert_print_dimensions


def test_library_options_and_threaded_pair_after_reopen():
    b.call({"op": "new"})
    b.call({"op": "units", "unit": "cm"})
    context = b.call({"op": "solid_context", "kind": "standard_part"})
    assert set(context["standard_parts"]) == set(stdparts.FAMILIES)
    assert context["standard_parts"]["iso4017"]["pitches"]["M3"] == .5
    assert context["standard_parts"]["iso7089"]["pitches"] == {}
    fields = {"kind": "standard_part", "plane": {"kind": "plane", "name": "Top"}, "size": "M3"}
    screw = {**fields, "family": "iso4017", "length": "0.5", "threaded": True}
    nut = {**fields, "family": "iso4032", "offset": "-0.45", "threaded": True, "clearance": "0.015"}
    before = b.doc.to_json()
    with pytest.raises(ValueError):
        b.call({"op": "solid_preview", **screw, "length": "-1"})
    preview = b.call({"op": "solid_preview", **screw})
    assert preview["volume"] > 0
    assert b.doc.to_json() == before
    result = b.call({"op": "solid", **screw})
    assert result["volume"] == pytest.approx(preview["volume"])
    b.call({"op": "solid", **nut})
    a, n = [part.shape for part in b.doc.state.parts.values()]
    assert K.is_valid(a) and K.is_valid(n)
    assert len(K.solids(a)) == len(K.solids(n)) == 1
    assert K.volume(K.common(a, n)) == pytest.approx(0, abs=1e-8)
    assert min(point[2] for point in K.vertex_points(a)) == pytest.approx(-5, abs=1e-5)
    assert max(point[2] for point in K.vertex_points(a)) == pytest.approx(2, abs=1e-5)

    saved = b.call({"op": "save"})["file"]
    b.call({"op": "open", "content": saved})
    fid = b.doc.features[0]["id"]
    ctx = b.call({"op": "solid_context", "kind": "standard_part", "id": fid})
    assert ctx["picks"]["plane"] == fields["plane"]
    assert ctx["params"]["length"] == 5
    assert b.doc.features[1]["params"]["clearance"] == .15
    b.call({"op": "solid", **screw, "id": fid, "length": "0.6"})
    a = next(iter(b.doc.state.parts.values())).shape
    assert min(point[2] for point in K.vertex_points(a)) == pytest.approx(-6, abs=1e-5)
    reply = b.call({"op": "export", "format": "3mf"})
    with ZipFile(io.BytesIO(base64.b64decode(reply["file"]))) as archive:
        model = ET.fromstring(archive.read("3D/3dmodel.model"))
        assert model.get("unit") == "millimeter"
        assert_print_dimensions(model, b.call({"op": "print_check"}))
        assert [obj.get("name") for obj in model.findall("./{*}resources/{*}object")] == ["ISO 4017 M3 × 6", "ISO 4032 M3"]


def test_catalog_thread_option_is_only_available_for_screws_and_nuts():
    b.call({"op": "new"})
    args = {"kind": "standard_part", "plane": {"kind": "plane", "name": "Top"}, "family": "iso7089", "size": "M4"}
    with pytest.raises(ValueError, match="нет моделируемой резьбы"):
        b.call({"op": "solid", **args, "threaded": True})
    preview = b.call({"op": "solid_preview", **args})
    assert preview["volume"] == pytest.approx((9**2 - 4.3**2) * .8 * 3.141592653589793 / 4)
