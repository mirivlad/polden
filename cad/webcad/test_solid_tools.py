"""Web adapter integration tests against real OpenCascade shapes."""
import json
import math
import unittest
from webcad import bridge as b
from freeshape import kernel as K

class SolidTools(unittest.TestCase):
    def setUp(self):
        b.call({"op":"new"})

    def sketch(self,tool,points,plane="Top"):
        b.call({"op":"begin_sketch","plane":plane})
        r=b.call({"op":"sketch_draw","tool":tool,"points":[{"uv":p,"free":True} for p in points]})
        b.call({"op":"sketch_finish"})
        return b.doc.features[-1]["id"],r

    def op(self,kind,**kw):
        return b.call({"op":"solid","kind":kind,**kw})

    def preview(self,kind,**kw):
        before=b.doc.to_json();undo=len(b.doc._undo);counter=b.doc._counter
        r=b.call({"op":"solid_preview","kind":kind,**kw})
        self.assertEqual(b.doc.to_json(),before)
        self.assertEqual(len(b.doc._undo),undo)
        self.assertEqual(b.doc._counter,counter)
        return r

    def test_face_sketch_visibility_and_extrusion_direction(self):
        result = b.call({"op": "demo"})
        pid = next(iter(b.doc.state.parts))
        part = b.doc.state.parts[pid]
        face_index = max(range(len(K.faces(part.shape))), key=lambda i: K.face_info(K.faces(part.shape)[i])["c"][2])
        view = b.call({"op": "begin_sketch", "face": {"part": pid, "index": face_index}})
        frame = K.Plane.from_dict(view["frame"])
        points = [frame.to_local(point) for point in [(15, 10, 10), (25, 20, 10)]]
        b.call({"op": "sketch_draw", "tool": "rect",
                "points": [{"uv": list(point), "free": True} for point in points]})
        sketch = b.call({"op": "sketch_finish"})
        sid = sketch["features"][-1]["id"]
        self.assertNotIn(sid, sketch["hidden_sketches"])

        pick = {"sketch": sid, "regions": [0], "value": 4, "operation": "remove", "diagnostic": True}
        inward_flip = frame.normal[2] > 0
        outward = self.preview("extrude", **pick, flip=not inward_flip)
        self.assertIn("не пересекает", outward["error"])
        inward = self.preview("extrude", **pick, flip=inward_flip)
        self.assertAlmostEqual(inward["volume"], result["volume"] - 400)
        self.assertEqual(inward["manipulators"][0]["value"], -outward["manipulators"][0]["value"])

        committed = self.op("extrude", **pick, flip=inward_flip)
        self.assertIn(sid, committed["hidden_sketches"])
        self.assertNotIn(sid, b.call({"op": "undo"})["hidden_sketches"])
        self.assertIn(sid, b.call({"op": "redo"})["hidden_sketches"])
        shown = b.call({"op": "sketch_visibility", "id": sid, "hidden": False})
        self.assertNotIn(sid, shown["hidden_sketches"])
        self.assertNotIn(sid, b.call({"op": "open", "content": b.doc.to_json()})["hidden_sketches"])
        hidden = b.call({"op": "sketch_visibility", "id": sid, "hidden": True})
        self.assertIn(sid, hidden["hidden_sketches"])
        self.assertIn(sid, b.call({"op": "open", "content": b.doc.to_json()})["hidden_sketches"])

        legacy = json.loads(b.doc.to_json())
        params = legacy["features"][-1]["params"]
        params.pop("strict_direction")
        params["flip"] = not inward_flip
        reopened = b.call({"op": "open", "content": json.dumps(legacy)})
        self.assertAlmostEqual(reopened["volume"], inward["volume"])

    def test_measurement_uses_exact_geometry_and_document_units(self):
        b.call({"op": "demo"})
        pid = next(iter(b.doc.state.parts))
        b.call({"op": "begin_sketch", "plane": "Top"})
        for centre in ([10, 15], [30, 15]):
            b.call({"op": "sketch_draw", "tool": "point", "points": [{"uv": centre, "free": True}]})
        b.call({"op": "sketch_finish"})
        self.op("hole", sketch=b.doc.features[-1]["id"], scope=[pid], diameter=6)
        b.call({"op": "units", "unit": "cm"})
        shape = b.doc.state.parts[pid].shape
        measurements_before = b.doc.to_json(), list(b.doc._undo), list(b.doc._redo), b.doc.dirty

        def pick(kind, index):
            return {"kind": kind, "part": pid, "index": index}

        def measure(*picks):
            return b.call({"op": "measure", "picks": list(picks)})

        solid = dict(measure({"kind": "part", "part": pid})["rows"])
        self.assertEqual(solid["Size"], "4 × 3 × 1 cm")
        self.assertEqual(solid["Volume"], "11.43 cm³")
        cylinder_ids = [i for i, face in enumerate(K.faces(shape)) if "r" in K.face_info(face)]
        self.assertEqual(len(cylinder_ids), 2)
        self.assertEqual(dict(measure(pick("face", cylinder_ids[0]))["rows"])["Diameter"], "0.6 cm")
        axes = dict(measure(*(pick("face", i) for i in cylinder_ids))["rows"])
        self.assertEqual(axes["Axis to axis"], "2 cm")

        rim_ids = [i for i, edge in enumerate(K.edges(shape))
                   if "r" in (info := K.edge_info(edge)) and math.isclose(info["c"][2], 10)]
        self.assertEqual(len(rim_ids), 2)
        rims = measure(*(pick("edge", i) for i in rim_ids))
        self.assertEqual(dict(rims["rows"])["Centre to centre"], "2 cm")
        self.assertEqual(sorted(rims["line"]), [[10, 15, 10], [30, 15, 10]])
        corner = next(i for i, p in enumerate(K.vertex_points(shape)) if tuple(p) == (40, 30, 10))
        position = dict(measure(pick("vertex", corner))["rows"])["Position"]
        self.assertEqual(position, "(4, 3, 1) cm")
        with self.assertRaisesRegex(ValueError, "геометрия больше недоступна"):
            measure(pick("edge", -1))
        self.assertEqual((b.doc.to_json(), b.doc._undo, b.doc._redo, b.doc.dirty), measurements_before)

    def test_offset_plane_rebuilds_dependent_shapes_and_preserves_history(self):
        create = {"op": "datum_plane", "base": {"k": "plane", "ref": {"kind": "std", "name": "Top"}},
                  "offset": 15}
        result = b.call(create)
        datum = result["features"][-1]["id"]
        self.assertEqual(result["datum_planes"][datum]["o"], [0, 0, 15])
        view = b.call({"op": "begin_sketch", "datum": datum})
        self.assertEqual(view["plane"], {"kind": "plane", "fid": datum})
        b.call({"op": "sketch_draw", "tool": "rect", "points": [{"uv": [0, 0]}, {"uv": [20, 10]}]})
        b.call({"op": "sketch_finish"})
        sketch = b.doc.features[-1]["id"]
        self.assertAlmostEqual(self.op("extrude", sketch=sketch, regions=[0], value=5)["volume"], 1000)

        def heights():
            return [point[2] for point in K.bbox(next(iter(b.doc.state.parts.values())).shape)]

        self.assertAlmostEqual(heights()[0], 15, places=5)
        self.assertAlmostEqual(heights()[1], 20, places=5)
        edit = b.call({"op": "datum_plane_context", "id": datum})
        self.assertEqual(edit["base"], "Top")
        self.assertEqual(edit["offset"], 15)
        b.call({**create, "id": datum, "offset": 25})
        self.assertAlmostEqual(heights()[0], 25, places=5)
        self.assertAlmostEqual(heights()[1], 30, places=5)
        b.call({"op": "undo"})
        self.assertAlmostEqual(heights()[0], 15, places=5)
        b.call({"op": "redo"})
        self.assertAlmostEqual(heights()[0], 25, places=5)
        b.call({"op": "open", "content": b.doc.to_json()})
        self.assertAlmostEqual(heights()[1], 30, places=5)

        context = b.call({"op": "datum_plane_context", "base": datum})
        source = next(item["ref"] for item in context["bases"] if item["key"] == datum)
        result = b.call({**create, "base": source, "offset": -5})
        child = result["features"][-1]["id"]
        self.assertEqual(result["datum_planes"][child]["o"], [0, 0, 20])
        history = b.doc.to_json(), len(b.doc._undo)
        with self.assertRaisesRegex(K.KernelError, "Missing plane"):
            b.call({**create, "id": datum, "base": {"k": "plane", "ref": {"kind": "plane", "fid": child}}})
        self.assertEqual((b.doc.to_json(), len(b.doc._undo)), history)

    def test_offset_plane_from_a_selected_model_face(self):
        b.call({"op": "demo"})
        part = next(iter(b.doc.state.parts.values()))
        faces = K.faces(part.shape)
        index = next(i for i, face in enumerate(faces) if math.isclose(K.face_info(face)["c"][2], 10))
        context = b.call({"op": "datum_plane_context", "face": {"part": part.id, "index": index}})
        self.assertEqual(context["base"], "face")
        source = next(item["ref"] for item in context["bases"] if item["key"] == "face")
        result = b.call({"op": "datum_plane", "base": source, "offset": 5})
        fid = result["features"][-1]["id"]
        expected = K.planar_face_plane(faces[index]).offset(5)
        self.assertEqual(result["datum_planes"][fid], expected.to_dict())
        self.assertEqual(b.call({"op": "datum_plane_context", "id": fid})["base"], "face")

    def test_scoped_hole_preview_edit_and_document_roundtrip(self):
        b.call({"op": "demo"})
        target = next(iter(b.doc.state.parts))
        profile, _ = self.sketch("rect", [(0, 0), (40, 30)])
        self.op("extrude", sketch=profile, regions=[0], operation="new", value=5, flip=True)
        neighbour = next(pid for pid in b.doc.state.parts if pid != target)
        centres, _ = self.sketch("point", [(20, 15)])
        request = {"sketch": centres, "scope": [target], "diameter": 6, "end": "through"}
        through = 18000 - 90 * math.pi
        self.assertAlmostEqual(self.preview("hole", **request)["volume"], through, places=5)
        self.assertAlmostEqual(self.op("hole", **request)["volume"], through, places=5)
        self.assertAlmostEqual(K.volume(b.doc.state.parts[neighbour].shape), 6000, places=5)
        fid = b.doc.features[-1]["id"]
        context = b.call({"op": "hole_context", "id": fid})
        self.assertEqual(context["params"]["scope"], [target])
        self.assertEqual([sk["id"] for sk in context["sketches"]], [centres])
        blind = 18000 - 36 * math.pi
        self.assertAlmostEqual(self.op("hole", **{**request, "end": "blind", "depth": 4, "tip": False}, id=fid)["volume"], blind, places=5)
        self.assertAlmostEqual(b.call({"op": "undo"})["volume"], through, places=5)
        self.assertAlmostEqual(b.call({"op": "redo"})["volume"], blind, places=5)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], blind, places=5)
        before = b.doc.to_json(), len(b.doc._undo)
        with self.assertRaisesRegex(ValueError, "Select a body"):
            self.op("hole", **{**request, "scope": ["missing"]}, id=fid)
        self.assertEqual((b.doc.to_json(), len(b.doc._undo)), before)

    def test_shell_preview_and_edit_face_references(self):
        b.call({"op": "demo"})
        pid, part = next(iter(b.doc.state.parts.items()))
        faces = K.faces(part.shape)
        top = next(i for i, face in enumerate(faces) if K.face_info(face)["n"][2] > 0.9)
        opening = [{"part": pid, "index": top}]
        b.call({"op": "units", "unit": "cm"})
        self.assertAlmostEqual(self.preview("shell", faces=opening, value="0.2")["volume"], 4512)
        self.assertAlmostEqual(self.op("shell", faces=opening, value="0.2")["volume"], 4512)
        fid = b.doc.features[-1]["id"]
        ctx = b.call({"op": "solid_context", "kind": "shell", "id": fid})
        self.assertEqual(ctx["picks"]["faces"], opening)
        self.assertEqual(ctx["params"]["thickness"], 2)
        self.assertFalse(ctx["picks"]["missing"])

        edit = dict(id=fid, faces=opening, value="1 mm", outward=True)
        outside = self.preview("shell", **edit)["volume"]
        self.assertAlmostEqual(self.op("shell", **edit)["volume"], outside)
        shape = b.doc.state.parts[pid].shape
        self.assertTrue(K.is_valid(shape))
        low, high = K.bbox(shape)
        for actual, expected in zip(high - low, [42, 32, 11]):
            self.assertAlmostEqual(actual, expected, places=5)
        self.assertAlmostEqual(b.call({"op": "undo"})["volume"], 4512)
        self.assertAlmostEqual(b.call({"op": "redo"})["volume"], outside)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], outside)
        before = b.doc.to_json(), list(b.doc._undo)
        with self.assertRaisesRegex(ValueError, "smaller thickness"):
            self.preview("shell", **{**edit, "value": "20 mm", "outward": False})
        self.assertEqual((b.doc.to_json(), b.doc._undo), before)

    def test_draft_preview_and_edit_neutral_reference(self):
        b.call({"op": "demo"})
        pid, part = next(iter(b.doc.state.parts.items()))
        normals = [K.face_info(face)["n"] for face in K.faces(part.shape)]
        sides = [{"part": pid, "index": i} for i, normal in enumerate(normals) if abs(normal[2]) < 0.1]
        bottom = next(i for i, normal in enumerate(normals) if normal[2] < -0.9)
        angle = math.tan(math.radians(5))
        expected = 12000 - 7000 * angle + 4000 / 3 * angle ** 2
        args = dict(faces=sides, value="5 deg", neutral={"kind": "plane", "name": "Top"})
        self.assertAlmostEqual(self.preview("draft", **args)["volume"], expected)
        self.assertAlmostEqual(self.op("draft", **args)["volume"], expected)
        fid = b.doc.features[-1]["id"]
        ctx = b.call({"op": "solid_context", "kind": "draft", "id": fid})
        self.assertEqual(ctx["picks"]["neutral"], args["neutral"])
        self.assertEqual(ctx["picks"]["faces"], sides)
        self.assertFalse(ctx["picks"]["missing"])

        neutral = {"kind": "face", "part": pid, "index": bottom}
        replacement = dict(id=fid, faces=sides[1:], value="8 deg", neutral=neutral, flip=True)
        adjusted = self.preview("draft", **replacement)["volume"]
        self.assertNotAlmostEqual(adjusted, expected)
        self.assertAlmostEqual(self.op("draft", **replacement)["volume"], adjusted)
        self.assertTrue(K.is_valid(b.doc.state.parts[pid].shape))
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], adjusted)
        ctx = b.call({"op": "solid_context", "kind": "draft", "id": fid})
        self.assertEqual(ctx["picks"]["neutral"], neutral)
        self.assertEqual(ctx["picks"]["faces"], sides[1:])
        baseline = b.doc.to_json(), list(b.doc._undo)
        with self.assertRaisesRegex(ValueError, "Can't draft"):
            self.preview("draft", **{**replacement, "faces": [{"part": pid, "index": bottom}]})
        self.assertEqual((b.doc.to_json(), b.doc._undo), baseline)

    def test_sweep_replaces_trajectory_and_preserves_history(self):
        profile, _ = self.sketch("rect", [(-1, -1), (1, 1)])
        paths = [self.sketch("line", [(0, 0), (0, height)], plane="Front")[0] for height in (20, 30)]
        refs = [{"kind": "sketch_chain", "sketch": sketch,
                 "entity": next(iter(b.doc.state.sketches[sketch].sketch.entities))} for sketch in paths]
        sections = [{"kind": "region", "sketch": profile, "index": 0}]
        self.assertAlmostEqual(self.preview("sweep", sections=sections, path=refs[:1])["volume"], 80)
        self.assertAlmostEqual(self.op("sweep", sections=sections, path=refs[:1])["volume"], 80)
        fid = b.doc.features[-1]["id"]
        direction = {"kind": "std", "name": "Y"}
        edit = dict(id=fid, sections=sections, path=refs[1:], control="lock_direction", lock_dir=direction)
        self.assertAlmostEqual(self.preview("sweep", **edit)["volume"], 120)
        self.assertAlmostEqual(self.op("sweep", **edit)["volume"], 120)
        ctx = b.call({"op": "solid_context", "kind": "sweep", "id": fid})
        self.assertEqual(ctx["picks"]["path"], refs[1:])
        self.assertEqual(ctx["picks"]["lock_dir"], direction)
        self.assertFalse(ctx["picks"]["missing"])
        self.assertAlmostEqual(b.call({"op": "undo"})["volume"], 80)
        self.assertAlmostEqual(b.call({"op": "redo"})["volume"], 120)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], 120)
        before = b.doc.to_json()
        with self.assertRaisesRegex(ValueError, "Выберите траекторию"):
            self.op("sweep", **{**edit, "path": []})
        self.assertEqual(b.doc.to_json(), before)

    def test_loft_order_and_replacement_use_native_sections(self):
        first, _ = self.sketch("rect", [(-5, -5), (5, 5)])
        sections = [{"kind": "region", "sketch": first, "index": 0}]
        for offset, half in ((12, 3), (20, 4)):
            b.call({"op": "datum_plane", "base": {"k": "plane", "ref": {"kind": "std", "name": "Top"}},
                    "offset": offset})
            b.call({"op": "begin_sketch", "datum": b.doc.features[-1]["id"]})
            b.call({"op": "sketch_draw", "tool": "rect", "points": [{"uv": [-half, -half]}, {"uv": [half, half]}]})
            b.call({"op": "sketch_finish"})
            sections.append({"kind": "region", "sketch": b.doc.features[-1]["id"], "index": 0})
        full = (100 + 60 + 36) * 12 / 3 + (36 + 48 + 64) * 8 / 3
        self.assertAlmostEqual(self.preview("loft", sections=sections, ruled=True)["volume"], full)
        self.assertAlmostEqual(self.op("loft", sections=sections, ruled=True)["volume"], full)
        fid = b.doc.features[-1]["id"]
        selected = [sections[2], sections[0]]
        shortened = (64 + 80 + 100) * 20 / 3
        edit = dict(id=fid, sections=selected, ruled=True)
        self.assertAlmostEqual(self.preview("loft", **edit)["volume"], shortened)
        self.assertAlmostEqual(self.op("loft", **edit)["volume"], shortened)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], shortened)
        ctx = b.call({"op": "solid_context", "kind": "loft", "id": fid})
        self.assertEqual(ctx["picks"]["sections"], selected)
        self.assertTrue(ctx["params"]["ruled"])
        self.assertTrue(K.is_valid(next(iter(b.doc.state.parts.values())).shape))
        before = b.doc.to_json()
        with self.assertRaisesRegex(ValueError, "минимум два"):
            self.op("loft", **{**edit, "sections": selected[:1]})
        self.assertEqual(b.doc.to_json(), before)

    def test_split_edits_cutters_and_the_side_of_each_cut(self):
        b.call({"op": "demo"})
        pid = next(iter(b.doc.state.parts))
        def datum(name, offset):
            b.call({"op": "datum_plane", "base": {"k": "plane", "ref": {"kind": "std", "name": name}},
                    "offset": offset})
            return {"kind": "plane", "id": b.doc.features[-1]["id"]}
        top, right, replacement = datum("Top", 5), datum("Right", 20), datum("Right", 10)
        tools = [{"pick": pick, "both": True, "flip": False} for pick in (top, right)]
        preview = self.preview("split", parts=[pid], tools=tools)
        self.assertAlmostEqual(preview["volume"], 12000)
        self.assertEqual(len(preview["meshes"]), 4)
        self.op("split", parts=[pid], tools=tools)
        fid = b.doc.features[-1]["id"]
        self.assertEqual(len(b.doc.state.parts), 4)
        edited = [{"pick": top, "both": False, "flip": False}, {"pick": replacement, "both": False, "flip": True}]
        preview = self.preview("split", id=fid, parts=[pid], tools=edited)
        self.assertAlmostEqual(preview["volume"], 1500)
        self.assertEqual([arrow["split_index"] for arrow in preview["manipulators"]], [0, 1])
        self.assertAlmostEqual(self.op("split", id=fid, parts=[pid], tools=edited)["volume"], 1500)
        ctx = b.call({"op": "solid_context", "kind": "split", "id": fid})
        self.assertEqual(ctx["picks"]["parts"], [pid])
        self.assertEqual(ctx["picks"]["tools"], edited)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], 1500)
        prev = b.doc.to_json()
        with self.assertRaisesRegex(ValueError, "don't cut through"):
            self.op("split", id=fid, parts=[pid], tools=[{"pick": {"kind": "plane", "name": "Top"}}])
        self.assertEqual(b.doc.to_json(), prev)

    def test_mirror_bodies_edits_plane_and_merge_scope(self):
        b.call({"op": "demo"})
        pid = next(iter(b.doc.state.parts))
        b.call({"op": "datum_plane", "base": {"k": "plane", "ref": {"kind": "std", "name": "Right"}},
                "offset": 10})
        offset = b.doc.features[-1]["id"]
        args = {"parts": [pid], "plane": {"kind": "plane", "name": "Right"}}
        self.assertAlmostEqual(self.preview("mirror", **args)["volume"], 24000)
        self.assertAlmostEqual(self.op("mirror", **args)["volume"], 24000)
        fid = b.doc.features[-1]["id"]
        mirror = next(part for part in b.doc.state.parts.values() if part.id != pid)
        self.assertAlmostEqual(K.mass_props(mirror.shape)["centroid"][0], -20)
        edit = dict(id=fid, parts=[pid], plane={"kind": "plane", "id": offset}, operation="remove", scope=[pid])
        self.assertAlmostEqual(self.preview("mirror", **edit)["volume"], 6000)
        self.assertAlmostEqual(self.op("mirror", **edit)["volume"], 6000)
        ctx = b.call({"op": "solid_context", "kind": "mirror", "id": fid})
        self.assertEqual(ctx["picks"]["plane"], edit["plane"])
        self.assertEqual(ctx["picks"]["scope"], [pid])
        self.assertAlmostEqual(b.call({"op": "undo"})["volume"], 24000)
        self.assertAlmostEqual(b.call({"op": "redo"})["volume"], 6000)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], 6000)

    def test_mirror_features_and_faces_reuse_the_boss_geometry(self):
        profile, _ = self.sketch("rect", [(-20, -10), (20, 10)])
        self.op("extrude", sketch=profile, regions=[0], value=5)
        b.call({"op": "datum_plane", "base": {"k": "plane", "ref": {"kind": "std", "name": "Top"}}, "offset": 5})
        b.call({"op": "begin_sketch", "datum": b.doc.features[-1]["id"]})
        b.call({"op": "sketch_draw", "tool": "circle", "points": [{"uv": [8, 0]}, {"uv": [10, 0]}]})
        b.call({"op": "sketch_finish"})
        boss = self.op("extrude", sketch=b.doc.features[-1]["id"], regions=[0], value=6, operation="add")
        boss_id = boss["features"][-1]["id"]
        ctx = b.call({"op": "solid_context", "kind": "mirror"})
        self.assertIn(boss_id, ctx["mirror_features"])
        plane = {"kind": "plane", "name": "Right"}
        expect = 4000 + 2 * math.pi * 4 * 6
        self.assertAlmostEqual(self.preview("mirror", mirror_type="features", features=[boss_id], plane=plane)["volume"], expect)
        self.assertAlmostEqual(self.op("mirror", mirror_type="features", features=[boss_id], plane=plane)["volume"], expect)
        b.call({"op": "undo"})
        pid, part = next(iter(b.doc.state.parts.items()))
        face_indices = [i for i, face in enumerate(K.faces(part.shape))
                        if (info := K.face_info(face))["c"][2] > 5.01 and info["area"] < 120]
        self.assertEqual(len(face_indices), 2)
        refs = [{"part": pid, "index": i} for i in face_indices]
        self.assertAlmostEqual(self.op("mirror", mirror_type="faces", faces=refs, plane=plane)["volume"], expect)
        self.assertEqual(len(b.doc.state.parts), 1)

    def test_linear_grid_edits_direction_spacing_and_dimensionless_counts(self):
        b.call({"op": "demo"})
        b.call({"op": "units", "unit": "cm"})
        pid = next(iter(b.doc.state.parts))
        x = {"kind": "std", "name": "X"}
        y = {"kind": "std", "name": "Y"}
        grid = dict(parts=[pid], axis=x, count="#copies", spacing="6", second=True, axis2=y, count2="2", spacing2="5",
                    new_variables=[{"name": "copies", "kind": "number", "expr": "2"}])
        self.assertAlmostEqual(self.preview("linear_pattern", **grid)["volume"], 48000)
        self.assertAlmostEqual(self.op("linear_pattern", **grid)["volume"], 48000)
        fid = b.doc.features[-1]["id"]
        centres = sorted(tuple(round(c) for c in K.mass_props(p.shape)["centroid"][:2]) for p in b.doc.state.parts.values())
        self.assertEqual(centres, [(20, 15), (20, 65), (80, 15), (80, 65)])
        ctx = b.call({"op": "solid_context", "kind": "linear_pattern", "id": fid})
        self.assertEqual((ctx["picks"]["direction"], ctx["picks"]["direction2"]), (x, y))
        self.assertEqual((ctx["params"]["count"], ctx["params"]["spacing"]), ("#copies", 60))
        self.assertEqual(b.doc.state.vars["copies"], 2)
        self.assertEqual(b.doc.state.var_kinds["copies"], "number")
        edit = dict(id=fid, parts=[pid], axis=y, count="3", spacing="-4")
        self.assertAlmostEqual(self.preview("linear_pattern", **edit)["volume"], 36000)
        self.assertAlmostEqual(self.op("linear_pattern", **edit)["volume"], 36000)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], 36000)
        self.assertEqual(sorted(round(K.mass_props(p.shape)["centroid"][1]) for p in b.doc.state.parts.values()), [-65, -25, 15])
        prev = b.doc.to_json()
        with self.assertRaisesRegex(ValueError, "должно быть целым"):
            self.op("linear_pattern", **{**edit, "count": "2.5"})
        self.assertEqual(b.doc.to_json(), prev)

    def test_circular_pattern_edits_angle_and_axis(self):
        b.call({"op": "demo"})
        pid = next(iter(b.doc.state.parts))
        z = {"kind": "std", "name": "Z"}
        self.assertAlmostEqual(self.op("circular_pattern", parts=[pid], axis=z, count=4)["volume"], 48000)
        fid = b.doc.features[-1]["id"]
        y = {"kind": "std", "name": "Y"}
        edits = dict(id=fid, parts=[pid], axis=y, count="3", pattern_angle="90 deg")
        self.assertAlmostEqual(self.preview("circular_pattern", **edits)["volume"], 36000)
        self.assertAlmostEqual(self.op("circular_pattern", **edits)["volume"], 36000)
        ctx = b.call({"op": "solid_context", "kind": "circular_pattern", "id": fid})
        self.assertEqual(ctx["picks"]["axis"], y)
        self.assertEqual(ctx["params"]["angle"], 90)
        end = next(part for part in b.doc.state.parts.values() if abs(K.mass_props(part.shape)["centroid"][2] + 20) < .001)
        self.assertAlmostEqual(K.mass_props(end.shape)["centroid"][0], 5)

    def test_move_edits_xyz_rotation_vertex_links_and_scale_copy(self):
        b.call({"op": "demo"})
        pid, original = next(iter(b.doc.state.parts.items()))
        vertices = K.vertex_points(original.shape)
        zero = next(i for i, point in enumerate(vertices) if all(abs(a) < .001 for a in point))
        top = next(i for i, point in enumerate(vertices) if all(abs(a - want) < .001 for a, want in zip(point, (0, 0, 10))))
        a, c = ({"kind": "vertex", "part": pid, "index": i} for i in (zero, top))
        self.assertAlmostEqual(self.op("move", parts=[pid], dx=10, dy=-3, dz=2, rotation=90, axis="Z")["volume"], 12000)
        self.assertEqual(tuple(round(x) for x in K.mass_props(b.doc.state.parts[pid].shape)["centroid"]), (-5, 17, 7))
        fid = b.doc.features[-1]["id"]
        edit = dict(id=fid, parts=[pid], move_type="points", from_point=a, to_point=c)
        self.assertAlmostEqual(self.preview("move", **edit)["volume"], 12000)
        self.op("move", **edit)
        ctx = b.call({"op": "solid_context", "kind": "move", "id": fid})
        self.assertEqual((ctx["picks"]["from_point"], ctx["picks"]["to_point"]), (a, c))
        self.assertAlmostEqual(K.bbox(b.doc.state.parts[pid].shape)[1][2], 20, places=5)
        self.assertAlmostEqual(self.op("move", id=fid, parts=[pid], move_type="scale", scale="2", about=a, copy=True)["volume"], 108000)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], 108000)
        self.assertEqual(len(b.doc.state.parts), 2)
        self.assertAlmostEqual(K.volume(b.doc.state.parts[pid].shape), 12000)

    def test_external_thread_preview_edit_and_history(self):
        profile, _ = self.sketch("circle", [(0, 0), (3, 0)])
        unthreaded = self.op("extrude", sketch=profile, regions=[0], value=4)["volume"]
        context = b.call({"op": "solid_context", "kind": "thread"})
        part = context["catalog"]["parts"][0]
        cylinder, = part["thread_faces"]
        self.assertAlmostEqual(cylinder["diameter"], 6)
        faces = [{"part": part["id"], "index": cylinder["index"]}]
        full = self.preview("thread", faces=faces)["volume"]
        self.assertAlmostEqual(full, 91.8277, places=3)
        self.assertAlmostEqual(self.op("thread", faces=faces)["volume"], full, places=5)
        fid = b.doc.features[-1]["id"]
        ctx = b.call({"op": "solid_context", "kind": "thread", "id": fid})
        self.assertEqual(ctx["picks"]["faces"], faces)
        self.assertFalse(ctx["picks"]["missing"])
        edit = dict(id=fid, faces=faces, size="custom", major=6, pitch=1, length_mode="length",
                    length=2, left_hand=True, clearance=0.1)
        partial = self.preview("thread", **edit)["volume"]
        self.assertLess(full, partial)
        self.assertLess(partial, unthreaded)
        self.assertAlmostEqual(self.op("thread", **edit)["volume"], partial, places=5)
        self.assertTrue(K.is_valid(b.doc.state.parts[part["id"]].shape))
        self.assertAlmostEqual(b.call({"op": "undo"})["volume"], full, places=5)
        self.assertAlmostEqual(b.call({"op": "redo"})["volume"], partial, places=5)
        self.assertAlmostEqual(b.call({"op": "open", "content": b.doc.to_json()})["volume"], partial, places=5)
        params = b.doc.feature(fid)["params"]
        self.assertEqual((params["size"], params["length"], params["clearance"], params["left_hand"]),
                         ("custom", 2, 0.1, True))

    def test_internal_thread_accepts_a_bore_and_rejects_flat_faces(self):
        profile, _ = self.sketch("rect", [(-6, -6), (6, 6)])
        self.op("extrude", sketch=profile, regions=[0], value=4)
        centre, _ = self.sketch("point", [(0, 0)])
        pid = next(iter(b.doc.state.parts))
        base = self.op("hole", sketch=centre, scope=[pid], diameter=5)["volume"]
        part = b.call({"op": "solid_context", "kind": "thread"})["catalog"]["parts"][0]
        planar = next(face["index"] for face in part["faces"] if face["planar"])
        baseline = b.doc.to_json(), len(b.doc._undo)
        with self.assertRaisesRegex(ValueError, "цилиндрическую грань твёрдого тела"):
            self.op("thread", faces=[{"part": pid, "index": planar}], size="M6")
        self.assertEqual((b.doc.to_json(), len(b.doc._undo)), baseline)
        cylinder, = part["thread_faces"]
        faces = [{"part": pid, "index": cylinder["index"]}]
        threaded = self.op("thread", faces=faces, size="M6")["volume"]
        self.assertLess(threaded, base)
        self.assertAlmostEqual(threaded, 482.7411, places=3)
        self.assertTrue(K.is_valid(b.doc.state.parts[pid].shape))

    def test_sketch_sized_holes_and_counterbore(self):
        b.call({"op": "demo"})
        part = next(iter(b.doc.state.parts))
        centres, _ = self.sketch("circle", [(20, 15), (22, 15)])
        cut = 12000 - (4 * 10 + (9 - 4) * 2) * math.pi
        request = dict(sketch=centres, scope=[part], standard="sketch", style="counterbore",
                       counterbore_dia=6, counterbore_depth=2)
        self.assertAlmostEqual(self.preview("hole", **request)["volume"], cut, places=4)
        self.assertAlmostEqual(self.op("hole", **request)["volume"], cut, places=4)

    def test_extrude_end_modes_and_edit(self):
        sid,_=self.sketch("rect",[(10,0),(30,10)])
        kw=dict(sketch=sid,regions=[0],value=5)
        self.assertAlmostEqual(self.preview("extrude",**kw,end="symmetric")["volume"],1000,places=5)
        self.assertAlmostEqual(self.preview("extrude",**kw,second=True,depth2=7)["volume"],2400,places=5)
        self.assertLess(self.preview("extrude",**kw,draft=True,draft_angle=5)["volume"],1000)
        self.op("extrude",**kw)
        fid=b.doc.features[-1]["id"]
        ctx=b.call({"op":"solid_context","kind":"extrude","id":fid})
        self.assertEqual(ctx["picks"]["profiles"],[{"sketch":sid,"index":0}])
        self.assertFalse(ctx["meshes"])
        self.op("extrude",**{**kw,"value":10},id=fid,end="symmetric")
        self.assertEqual(b.doc.features[-1]["id"],fid)
        self.assertAlmostEqual(K.volume(next(iter(b.doc.state.parts.values())).shape),2000,places=5)
        b.call({"op":"undo"})
        self.assertEqual(b.doc.features[-1]["params"]["depth"],5)

    def test_thin_surface_open_curve_and_revolve(self):
        sid,r=self.sketch("line",[(10,0),(10,20)])
        eid=next(iter(r["draft"]["entities"]))
        curves=[{"kind":"sketch_chain","sketch":sid,"entity":eid,"only":[eid]}]
        kw=dict(curves=curves,value=5,creation="surface")
        p=self.preview("extrude",**kw)
        self.assertAlmostEqual(p["area"],100,places=4)
        self.assertAlmostEqual(self.preview("extrude",**{**kw,"creation":"thin"},thickness=2)["volume"],200,places=4)
        p=self.preview("revolve",**{**kw,"value":360},axis="Y",end="full")
        self.assertAlmostEqual(p["area"],400*math.pi,places=3)
        p=self.preview("revolve",**{**kw,"creation":"thin","value":360},axis="Y",end="full",thickness=2)
        self.assertAlmostEqual(p["volume"],800*math.pi,places=3)

    def test_full_center_arc_extrudes_and_roundtrips_with_its_endpoints(self):
        for shared in (False, True):
            with self.subTest(shared=shared):
                self.setUp()
                b.call({"op": "begin_sketch", "plane": "Top"})
                endpoint = {"uv": (12, 0)}
                if shared:
                    result = b.call({"op": "sketch_draw", "tool": "point", "points": [endpoint]})
                    pid = next(iter(result["draft"]["entities"].values()))["p"]
                    endpoint["ref"] = {"kind": "point", "id": pid}
                result = b.call({"op": "sketch_draw", "tool": "arc_center", "points": [
                    {"uv": (0, 0), "ref": {"kind": "point", "id": "origin"}}, endpoint, endpoint,
                ]})
                arc = next(e for e in result["draft"]["entities"].values() if e["type"] == "arc")
                self.assertEqual(arc["p1"] == arc["p2"], shared)
                self.assertEqual(len(result["regions"]), 1)
                self.assertAlmostEqual(result["regions"][0]["area"], math.pi * 12**2, places=5)
                b.call({"op": "sketch_finish"})
                sid = b.doc.features[-1]["id"]
                params = {"sketch": sid, "regions": [0], "value": 5}
                expected = math.pi * 12**2 * 5
                self.assertAlmostEqual(self.preview("extrude", **params)["volume"], expected, places=5)
                self.op("extrude", **params)
                reopened = b.call({"op": "open", "content": b.doc.to_json()})
                self.assertFalse(b.doc.errors)
                self.assertAlmostEqual(reopened["volume"], expected, places=5)
                saved = b.doc.feature(sid)["params"]["sketch"]
                self.assertIn(arc, saved["entities"].values())

    def test_revolve_sketch_axis_and_two_ends(self):
        sid,r=self.sketch("rect",[(10,0),(20,10)])
        b.call({"op":"begin_sketch","id":sid})
        r=b.call({"op":"sketch_draw","tool":"line","construction":True,"points":[{"uv":[0,-5]},{"uv":[0,15]}]})
        eid=next(i for i,e in r["draft"]["entities"].items() if e.get("construction"))
        b.call({"op":"sketch_finish"})
        axis={"kind":"sketch_line","sketch":sid,"line":eid}
        kw=dict(sketch=sid,regions=[0],axis=axis)
        full=self.preview("revolve",**kw,value=360,end="full")["volume"]
        self.assertAlmostEqual(full,3000*math.pi,places=4)
        self.assertAlmostEqual(self.preview("revolve",**kw,value=45,angle2=45,end="two")["volume"],full/4,places=4)
        self.op("revolve",**kw,value=90,end="symmetric")
        ctx=b.call({"op":"solid_context","kind":"revolve","id":b.doc.features[-1]["id"]})
        self.assertEqual(ctx["picks"]["axis"],axis)

    def test_model_face_and_up_to_vertex(self):
        b.call({"op":"demo"})
        part=next(iter(b.doc.state.parts.values()))
        faces=K.faces(part.shape)
        top=next(i for i,f in enumerate(faces) if abs(K.face_info(f)["c"][2]-10)<1e-6)
        pts=K.vertex_points(part.shape)
        v=next(i for i,p in enumerate(pts) if abs(p[2]-10)<1e-6)
        p=self.preview("extrude",sketch=b.doc.features[0]["id"],regions=[0],value=10,end="up_to_vertex",target={"kind":"vertex","part":part.id,"index":v},offset=2)
        self.assertAlmostEqual(p["volume"],21600,places=4)
        p=self.preview("extrude",faces=[{"part":part.id,"index":top}],value=5,operation="add")
        self.assertAlmostEqual(p["volume"],18000,places=4)

    def test_extrude_targets_and_mirrored_second_end(self):
        b.call({"op":"demo"})
        slab=next(iter(b.doc.state.parts.values()))
        move=b.doc.make_feature("move")
        move["params"].update(parts=[slab.id],dz=30)
        b.doc.add_feature(move)
        self.assertFalse(b.doc.errors)
        slab=next(iter(b.doc.state.parts.values()))
        faces,vertices=K.faces(slab.shape),K.vertex_points(slab.shape)
        z_bottom=min(range(len(faces)),key=lambda i:K.face_info(faces[i])["c"][2])
        z_top=max(range(len(vertices)),key=lambda i:vertices[i][2])
        sid,_=self.sketch("circle",[(20,15),(25,15)])
        area=25*math.pi
        common=dict(sketch=sid,regions=[0],operation="new")
        vertex={"kind":"vertex","part":slab.id,"index":z_top}
        for end,target,reach,extra in [
            ("up_to_next",None,30,{}),
            ("up_to_part",{"kind":"part","id":slab.id},30,{}),
            ("up_to_face",{"kind":"face","part":slab.id,"index":z_bottom},26,{"offset":"4 mm"}),
            ("up_to_vertex",vertex,40,{}),
            ("up_to_vertex",vertex,80,{"second":True,"end2":"symmetric"}),
        ]:
            with self.subTest(end=end,options=extra):
                r=self.preview("extrude",**common,end=end,target=target,**extra)
                self.assertAlmostEqual(r["volume"],12000+area*reach,places=3)
        preview=self.preview("extrude",**common,end="up_to_next",second=True,end2="blind",depth2=5)
        self.assertAlmostEqual(preview["volume"],12000+area*35,places=3)
        self.assertEqual([m["key"] for m in preview["manipulators"]],["flip","depth2"])

    def test_revolve_up_to_plane_with_mirrored_end(self):
        sid,_=self.sketch("rect",[(10,0),(20,10)],plane="Front")
        target={"kind":"plane","name":"Right"}
        kw=dict(sketch=sid,regions=[0],axis="Z",end="up_to_face",target=target)
        quarter=math.pi*(400-100)*10/4
        self.assertAlmostEqual(self.preview("revolve",**kw)["volume"],quarter,places=3)
        self.assertAlmostEqual(self.preview("revolve",**kw,mirror_end=True)["volume"],2*quarter,places=3)
        self.op("revolve",**kw,mirror_end=True)
        fid=b.doc.features[-1]["id"]
        ctx=b.call({"op":"solid_context","kind":"revolve","id":fid})
        self.assertEqual(ctx["picks"]["target"],target)
        self.assertTrue(ctx["params"]["mirror_end"])

    def test_fillet_chamfer_and_edit(self):
        b.call({"op":"demo"})
        part=next(iter(b.doc.state.parts.values()))
        pick={"part":part.id,"index":0}
        for mode,opts in [("fillet",{"variable":True,"radius2":.5}),("chamfer",{"chamfer_type":"two","distance2":.5,"tangent":False}),("chamfer",{"chamfer_type":"angle","chamfer_angle":30,"tangent":False})]:
            r=self.preview(mode,edges=[pick],value=1,**opts)
            self.assertLess(r["volume"],12000)
            self.assertGreater(r["volume"],11000)
        self.op("chamfer",edges=[pick],value=1)
        f=b.doc.features[-1]
        ctx=b.call({"op":"solid_context","kind":"chamfer","id":f["id"]})
        self.assertEqual(ctx["picks"]["edges"],[pick])
        self.op("chamfer",id=f["id"],edges=[pick],value=.5)
        self.assertEqual(b.doc.features[-1]["id"],f["id"])
        self.assertEqual(b.doc.features[-1]["params"]["distance"],.5)

    def test_auto_operation_and_direction(self):
        b.call({"op":"demo"})
        part=next(iter(b.doc.state.parts.values()))
        top=next(i for i,f in enumerate(K.faces(part.shape)) if abs(K.face_info(f)["c"][2]-10)<1e-6)
        r=self.preview("extrude",faces=[{"part":part.id,"index":top}],value=5,auto_op=True)
        self.assertEqual(r["inferred"]["operation"],"add")
        self.assertEqual(r["inferred"]["scope"],[part.id])
        sid,_=self.sketch("rect",[(100,100),(120,110)])
        r=self.preview("extrude",sketch=sid,regions=[0],value=5,operation="add",auto_op=True)
        self.assertEqual(r["inferred"]["operation"],"new")
        # A plane below the profile determines the reversed direction.
        r=self.preview("extrude",faces=[{"part":part.id,"index":top}],end="up_to_face",
                       target={"kind":"plane","name":"Top"},operation="new",value=5,auto_direction=True)
        self.assertTrue(r["inferred"]["flip"])
        self.assertEqual(r["manipulators"][0]["key"],"flip")

    def test_solid_expression_and_staged_variable(self):
        sid,_=self.sketch("rect",[(10,0),(30,10)])
        req=dict(sketch=sid,regions=[0],value="#length * 2",new_variables=[{"name":"length","expr":"5 mm","kind":"length"}])
        r=self.preview("extrude",**req)
        self.assertAlmostEqual(r["volume"],2000,places=5)
        self.assertEqual(r["manipulators"][0]["value"],10)
        self.assertEqual(len(b.doc.features),1)
        self.op("extrude",**req)
        self.assertEqual([x["type"] for x in b.doc.features],["sketch","measure_value","extrude"])
        self.assertEqual(b.doc.features[-1]["params"]["depth"],"#length * 2")
        b.call({"op":"variable","id":b.doc.features[1]["id"],"name":"length","expr":"8"})
        self.assertAlmostEqual(K.volume(next(iter(b.doc.state.parts.values())).shape),3200,places=5)
        b.call({"op":"undo"});b.call({"op":"undo"})
        self.assertEqual(len(b.doc.features),1)

    def test_native_manipulators_and_failure_diagnostics(self):
        sid,_=self.sketch("rect",[(10,0),(30,10)])
        r=self.preview("extrude",sketch=sid,regions=[0],value=10,second=True,depth2=4)
        self.assertEqual([a["key"] for a in r["manipulators"]],["value","depth2"])
        self.assertEqual(r["manipulators"][1]["value"],4)
        r=self.preview("extrude",sketch=sid,regions=[0],value=10,end="symmetric")
        self.assertEqual(r["manipulators"][0]["factor"],2)
        b.call({"op":"demo"})
        part=next(iter(b.doc.state.parts.values()))
        r=self.preview("fillet",edges=[{"part":part.id,"index":0}],value=1)
        self.assertTrue(r["manipulators"][0]["drag"])
        r=self.preview("fillet",edges=[{"part":part.id,"index":0}],value=100,diagnostic=True)
        self.assertIn("error",r);self.assertTrue(r["outlines"])

    def test_surface_has_no_solid_volume(self):
        sid,_=self.sketch("rect",[(10,0),(30,10)])
        curves=[{"kind":"region_edge","sketch":sid,"index":0,"edge":i} for i in range(4)]
        r=self.preview("extrude",creation="surface",curves=curves,value=15)
        self.assertAlmostEqual(r["area"],900,places=5)
        self.assertEqual(r["volume"],0)
        r=self.op("extrude",creation="surface",curves=curves,value=15)
        self.assertEqual(r["volume"],0)

    def test_profile_origin_survives_native_file_roundtrip(self):
        sid,_=self.sketch("rect",[(10,0),(30,10)])
        self.op("extrude",sketch=sid,regions=[0],value=5)
        catalog=b.call({"op":"solid_context","kind":"extrude"})["catalog"]
        part=catalog["parts"][0]
        z_face=next(i for i,f in enumerate(K.faces(b.doc.state.parts[part["id"]].shape))
                    if abs(K.face_info(f)["c"][2]-5)<1e-6)
        face={"part":part["id"],"index":z_face}
        region={"sketch":sid,"index":0}
        edges=part["faces"][z_face]["edges"]
        face_source={"of":"face","ref":face,"n":len(edges)}
        region_source={"of":"region","ref":region,"n":4}
        face_edges=[{"kind":"edge","part":face["part"],"index":i,"from":face_source} for i in edges]
        region_edges=[{"kind":"region_edge",**region,"edge":i,"from":region_source} for i in range(4)]
        curves=face_edges+region_edges
        self.op("extrude",creation="surface",curves=curves,value=3)
        f=b.doc.features[-1]
        saved=f["params"]["curves"]
        self.assertEqual(saved[0]["from"]["ref"],b.ref_for_pick(b.doc.state_before(2),face,"face"))
        self.assertEqual(saved[-1]["from"]["ref"],saved[-1]["region"])
        b.call({"op":"open","content":b.doc.to_json()})
        ctx=b.call({"op":"solid_context","kind":"extrude","id":f["id"]})
        self.assertEqual(ctx["picks"]["curves"],curves)
        self.assertEqual(ctx["picks"]["missing"],[])

    def test_unresolved_saved_reference_requires_explicit_replacement(self):
        b.call({"op":"demo"})
        part=next(iter(b.doc.state.parts.values()))
        pick={"part":part.id,"index":0}
        self.op("chamfer",edges=[pick],value=1)
        f=b.doc.features[-1]
        f["params"]["edges"].append({**f["params"]["edges"][0],"part":"missing-part","len":1000000})
        b.doc.rebuild()
        self.assertIn(f["id"],b.doc.errors)
        ctx=b.call({"op":"solid_context","kind":"chamfer","id":f["id"]})
        self.assertEqual(ctx["picks"]["edges"],[pick])
        self.assertEqual(ctx["picks"]["missing"],["edge"])
        before=b.doc.to_json()
        with self.assertRaisesRegex(ValueError,"утраченных ссылок"):
            self.op("chamfer",id=f["id"],edges=[pick],value=.5)
        self.assertEqual(b.doc.to_json(),before)
        with self.assertRaises(ValueError):
            self.op("chamfer",id=f["id"],edges=[pick],value=100,replace_missing=True)
        self.assertEqual(b.doc.to_json(),before)
        self.op("chamfer",id=f["id"],edges=[pick],value=.5,replace_missing=True)
        self.assertNotIn(f["id"],b.doc.errors)
        b.call({"op":"undo"})
        self.assertEqual(b.doc.to_json(),before)

    def test_document_length_units(self):
        sid,_=self.sketch("rect",[(10,0),(30,10)])
        b.doc.units="cm"
        r=self.preview("extrude",sketch=sid,regions=[0],value="2")
        self.assertAlmostEqual(r["volume"],4000,places=5)
        r=self.preview("extrude",sketch=sid,regions=[0],value="2 mm")
        self.assertAlmostEqual(r["volume"],400,places=5)

    def test_chain_catalog(self):
        sid,_=self.sketch("rect",[(10,0),(30,10)])
        catalog=b.call({"op":"solid_context","kind":"extrude"})["catalog"]["sketches"][sid]
        self.assertEqual(len(catalog["curves"]),4)
        self.assertTrue(all(len(c["chain"])==4 for c in catalog["curves"]))

if __name__=="__main__":unittest.main()
