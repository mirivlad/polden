"""Rebuild the editable workbench examples through the browser adapter."""

from pathlib import Path
import unittest

from freeshape import kernel as K
from webcad import bridge as b


EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def open_example(name):
    return b.call({"op": "open", "content": (EXAMPLES / name).read_text(encoding="utf-8")})


def change_size(name, value):
    return b.call({"op": "variable", "id": b.doc.features[0]["id"], "name": name,
                   "mtype": "fixed_length", "unit": "mm", "expr": str(value)})


def cylindrical_centres(shape, radius):
    return sorted(tuple(round(v, 3) for v in info["c"]) for face in K.faces(shape)
                  if abs((info := K.face_info(face)).get("r", 0) - radius) < 1e-5)


class PoldenExamples(unittest.TestCase):
    def test_bracket_retains_its_face_hole_locations_during_resize(self):
        opened = open_example("polden_angle_bracket.fshape")
        self.assertFalse(opened["errors"])
        self.assertAlmostEqual(opened["volume"], 11109.840735, places=3)
        [part_id] = b.doc.state.parts
        initial = cylindrical_centres(b.doc.state.parts[part_id].shape, 2.5)
        self.assertEqual(len(initial), 4)
        resized = change_size("rise", 29)
        self.assertAlmostEqual(resized["volume"], 12229.840735, places=3)
        shape = b.doc.state.parts[part_id].shape
        self.assertTrue(K.is_valid(shape))
        self.assertEqual(cylindrical_centres(shape, 2.5), initial)
        self.assertAlmostEqual(K.bbox(shape)[1][2], 33, places=4)
        saved = b.doc.to_json(), list(b.doc._undo)
        with self.assertRaisesRegex(ValueError, "Missing face reference"):
            change_size("rise", 6)
        self.assertEqual((b.doc.to_json(), b.doc._undo), saved)

    def test_case_retains_lid_and_post_alignment_during_resize(self):
        opened = open_example("esp32_devkitc_v4_case.fshape")
        self.assertFalse(opened["errors"])
        self.assertAlmostEqual(opened["volume"], 22297.054196, places=3)
        resized = change_size("height", 21)
        self.assertFalse(resized["errors"])
        self.assertAlmostEqual(resized["volume"], 24019.870153, places=3)
        bodies = {part.name: part.shape for part in b.doc.state.parts.values()}
        body, lid = bodies["Корпус"], bodies["Крышка"]
        self.assertTrue(K.is_valid(body) and K.is_valid(lid))
        self.assertAlmostEqual(K.bbox(lid)[0][2] - K.bbox(body)[1][2], 5, places=4)
        hole_centres = sorted(p[:2] for p in cylindrical_centres(lid, 1.7))
        post_centres = sorted(p[:2] for p in cylindrical_centres(body, 1.25))
        self.assertEqual(hole_centres, [(4.8, 4.8), (4.8, 36.2), (62.2, 4.8), (62.2, 36.2)])
        self.assertEqual(post_centres, hole_centres)
        self.assertAlmostEqual(b.call({"op": "undo"})["volume"], opened["volume"], places=3)
        self.assertAlmostEqual(b.call({"op": "redo"})["volume"], resized["volume"], places=3)
