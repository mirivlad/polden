"""Importing STEP through the web adapter retains exact, editable geometry."""

import pytest

from freeshape import kernel as K
from webcad import bridge as b


def test_step_units_roundtrip_and_transaction(tmp_path, monkeypatch):
    monkeypatch.setenv("FREESHAPE_STEP_CACHE", "off")
    b.call({"op": "demo"})
    source = tmp_path / "source.STP"
    b.doc.export(str(source))
    step = source.read_text()
    assert "SI_UNIT(.MILLI.,.METRE.)" in step
    source.write_text(step.replace("SI_UNIT(.MILLI.,.METRE.)", "SI_UNIT(.CENTI.,.METRE.)"))

    b.call({"op": "new"})
    b.call({"op": "units", "unit": "cm"})
    b.import_step_file(source.name, source)
    fid = b.doc.features[-1]["id"]
    params = b.doc.feature(fid)["params"]
    assert params["filename"] == "source.STP"
    assert params["brep"] and "data" not in params
    pid, part = next(iter(b.doc.state.parts.items()))
    lo, hi = K.bbox(part.shape)
    assert list(hi - lo) == pytest.approx([400, 300, 100])
    assert K.volume(part.shape) == pytest.approx(12_000_000)
    assert b.call({"op": "undo"})["volume"] == 0
    assert b.call({"op": "redo"})["volume"] == pytest.approx(12_000_000)
    result = b.call({"op": "open", "content": b.doc.to_json()})
    assert result["units"] == "cm"
    assert result["volume"] == pytest.approx(12_000_000)

    mirror = b.call({"op": "solid", "kind": "mirror", "parts": [pid],
                     "plane": {"kind": "plane", "name": "Right"}, "operation": "new"})
    assert mirror["volume"] == pytest.approx(24_000_000)
    assert len(b.doc.state.parts) == 2
    before = b.doc.to_json(), list(b.doc._undo)
    source.write_text("Not a STEP file")
    with pytest.raises(ValueError, match="Не удалось прочитать STEP"):
        b.import_step_file(source.name, source)
    assert (b.doc.to_json(), b.doc._undo) == before
