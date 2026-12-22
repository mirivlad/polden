"""Browser assembly commands, including links to pre-stable-ID studio files."""
import json
from pathlib import Path

import pytest

from webcad import bridge


EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def command(action, **args):
    response = json.loads(bridge.dispatch(json.dumps(dict(op="assembly", action=action, **args))))
    assert "error" not in response, response.get("error")
    return response["result"]


def open_studio():
    bridge.call({"op": "open", "content": (EXAMPLES / "hinge_parts.fshape").read_text()})


def test_hinge_drive_reopen_and_rebuild():
    open_studio()
    state = command("open", content=(EXAMPLES / "hinge.fasm").read_text())
    assert state["dof"] == 1
    assert not any(i["copy"] for i in state["instances"])
    state = command("drive", id="M5", amount=30)
    assert state["mates"][1]["angle"] == pytest.approx(30)
    assert state["instances"][1]["T"][2][3] == pytest.approx(10)
    assert command("check") == {"pairs": [], "unchecked": []}
    saved = command("save")["file"]
    bridge.call({"op": "new"})
    assert not command("refresh")["instances"]
    copy = command("open", content=saved)
    assert all(i["copy"] for i in copy["instances"])
    assert copy["dof"] == 1
    open_studio()
    command("open", content=saved)
    bridge.call({"op": "depth", "id": "F2", "value": 14})
    state = command("refresh")
    assert state["dirty"] and state["dof"] == 1
    assert not any(m["error"] for m in state["mates"])
    assert state["instances"][1]["T"][2][3] == pytest.approx(14)
    assert state["mates"][1]["angle"] == pytest.approx(30)
    assert command("check") == {"pairs": [], "unchecked": []}
    command("drive", id="M5", amount=10)
    bridge.call({"op": "depth", "id": "F2", "value": 16})
    command("refresh")
    undone = command("undo")
    assert undone["instances"][1]["T"][2][3] == pytest.approx(16)
    assert undone["mates"][1]["angle"] == pytest.approx(30)


def test_mate_from_picked_edges_and_history():
    open_studio()
    assert command("insert", part="F2:p1")["instances"][0]["fixed"]
    assert command("insert", part="F4:p1")["dof"] == 6
    state = command("mate", type="revolute", a=dict(id="I1", kind="edge", index=14),
                    b=dict(id="I2", kind="edge", index=13))
    assert state["dof"] == 1
    assert state["instances"][1]["T"][2][3] == pytest.approx(10)
    assert command("undo")["dof"] == 6
    assert command("redo")["dof"] == 1
    assert command("fixed", id="I2")["dof"] == 0
    assert command("fixed", id="I2")["dof"] == 1
    assert command("unmate", id=state["mates"][0]["id"])["dof"] == 6
    assert command("remove", id="I2")["dof"] == 0


def test_overlap_hidden_and_touching():
    part = bridge.call({"op": "demo"})["parts"][0]["id"]
    command("insert", part=part)
    state = command("insert", part=part)
    dx = state["instances"][1]["T"][0][3]
    command("move", id="I2", delta=[20 - dx, 0, 0])
    hit = command("check")
    assert hit == {"pairs": [{"a": "I1", "b": "I2", "volume": pytest.approx(6000)}], "unchecked": []}
    command("hidden", id="I2")
    assert not command("check")["pairs"]
    command("undo")
    assert command("check") == hit
    command("move", id="I2", delta=[20, 0, 0])
    assert not command("check")["pairs"]


def test_rejected_open_preserves_assembly():
    open_studio()
    command("insert", part="F2:p1")
    unsupported = json.loads((EXAMPLES / "hinge.fasm").read_text())
    unsupported["patterns"] = [{}]
    with pytest.raises(ValueError):
        bridge.call({"op": "assembly", "action": "open", "content": json.dumps(unsupported)})
    assert len(command("refresh")["instances"]) == 1
