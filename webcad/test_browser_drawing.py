"""Drawing previews use paper millimetres and the current visible studio geometry."""
import json
from pathlib import Path

import pytest

from webcad import bridge


def preview():
    reply = json.loads(bridge.dispatch('{"op":"drawing"}'))
    assert "error" not in reply, reply.get("detail")
    return reply["result"]


def test_a4_views_follow_depth_without_modifying_history():
    source = Path(__file__).resolve().parents[1] / "examples" / "hinge_parts.fshape"
    bridge.call({"op": "open", "content": source.read_text()})
    for depth in (10, 14):
        if depth != 10:
            bridge.call({"op": "depth", "id": "F2", "value": depth})
        before = bridge.call({"op": "save"})["file"]
        sheet = preview()
        assert sheet["size"] == [297, 210]
        assert sheet["scale"] == "1:2"
        assert sheet["styles"]["HIDDEN"][1]
        edges = [it for it in sheet["items"] if it[1] == "VISIBLE"]
        assert len({it[2] for it in edges}) == 4
        front = edges[0][2]
        lines = [(it[3], it[4]) for it in edges if it[2] == front and it[0] == "line"]
        assert any(a[0] == b[0] and abs(a[1] - b[1]) == pytest.approx(depth / 2) for a, b in lines)
        assert bridge.call({"op": "save"})["file"] == before


def test_no_visible_geometry():
    for op in ("new", "demo"):
        bridge.call({"op": op})
        bridge.doc.hidden_parts.update(bridge.doc.state.parts)
        with pytest.raises(ValueError, match="Нет видимых деталей"):
            bridge.call({"op": "drawing"})
